/** Private, independent AWS execution profile. A matching read is NOT a grant. Caller must keep one SQL transaction. */
import { z } from "zod";
import {approvedBaseSchema} from '../isolated-artifact/base';
import {customerAuthGateway,customerEgressQualified} from './egress';
import {customerObservers} from "./attestation";
import type { Sql } from "@/lib/controlplane/types";
import { digest } from "@/lib/controlplane/digest";
import { AWS_CONNECTION_REGIONS } from "@/lib/aws-bootstrap-input";
import { parseRoleArn } from "@/lib/credentials/aws/arn";
import { confirmAwsCustodyParity } from "../aws-custody-parity";
import { readCustomerReleaseWitness,customerReleaseWitnessOf,type CustomerReleaseWitness } from "../customer-release-witness";
import type { AwsBetaScope } from "../aws-target";

const exact=(p:RegExp,max=256)=>z.string().max(max).refine(s=>p.exec(s)?.[0]===s);
const id=exact(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/), sha=exact(/^[a-f0-9]{64}$/);
const name=exact(/^[a-z][a-z0-9-]{0,62}$/);
const stamp=exact(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/).refine(s=>Number.isFinite(Date.parse(s))&&new Date(Date.parse(s)).toISOString()===s);
const arn=exact(/^arn:aws:iam::[0-9]{12}:role\/(?:[A-Za-z0-9+=,.@_-]+\/)*[A-Za-z0-9+=,.@_-]{1,64}$/);
const role=z.strictObject({arn,roleId:exact(/^AROA[A-Z0-9]{12,31}$/)});
const policy=z.strictObject({
 accountId:exact(/^[0-9]{12}$/).refine(s=>s!=="000000000000"),region:z.enum(AWS_CONNECTION_REGIONS),connectionId:id,
 observe:role,deploy:role,bootstrapBuilder:role,isolatedBuilder:role,publisher:role,taskExecution:role,task:role,secretWriter:role.optional(),
 builderProfile:z.literal("customer.aws.nitro-rootless.v1"),builderPolicyDigest:sha, isolation:z.strictObject({hostImage:sha,kernel:sha,rootfs:sha,buildkit:sha,mirrorPolicy:sha,maxSeconds:z.literal(300),maxVcpu:z.literal(1),memoryMiB:z.literal(1024)}),
 // This host/controller role is not a CodeBuild service role and never goes into the build guest.
 sourceBucket:exact(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),repositoryName:exact(/^[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$/,200),
 cluster:name,service:name,taskFamily:name,containerName:name,
 hostname:exact(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/),
 targetGroupArn:exact(/^arn:aws:elasticloadbalancing:[a-z0-9-]+:\d{12}:targetgroup\/[A-Za-z0-9-]{1,32}\/[0-9a-f]{16}$/),
 vpc:exact(/^vpc-[a-f0-9]{17}$/),subnets:z.tuple([exact(/^subnet-[a-f0-9]{17}$/),exact(/^subnet-[a-f0-9]{17}$/)]),
 securityGroup:exact(/^sg-[a-f0-9]{17}$/),cpu:z.literal(256),memory:z.literal(512),port:z.number().int().min(1).max(65535),
 runtimeLogs:z.strictObject({group:exact(/^\/zenith\/customer\/[a-z0-9][a-z0-9_.-]{0,60}(?:\/[a-z0-9][a-z0-9_.-]{0,60}){1,3}$/,240),streamPrefix:name}).optional(),
 // Time-bounded independent operator permission review, not an IAM check or guest/serving evidence.
 permissionReviewDigest:sha, networkReviewDigest:sha,egressSetDigest:sha,
 qualificationDigest:sha,validatorImage:exact(/^sha256:[a-f0-9]{64}$/),runtimeBases:z.array(approvedBaseSchema).max(4).refine(b=>new Set(b.map(x=>x.manifestDigest)).size===b.length), observers:customerObservers, brokerHost:exact(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/,127),brokerSpki:sha,control:role.optional(),authGateway:customerAuthGateway.optional()
});
const native=z.strictObject({connectionId:id,mode:z.enum(["aws_assume_role","oidc_web_identity"]),observe:arn,deploy:arn,bootstrapBuilder:arn,secretWriter:arn.optional()});
const frame=z.strictObject({generation:z.number().int().min(1).max(2147483647),custodyDigest:sha,policy,native,validUntil:stamp});
export type CustomerExecutionPolicy=z.infer<typeof policy>&{scope:AwsBetaScope;generation:number;digest:string;targetDigest:string;validUntil:string;mode:"aws_assume_role"|"oidc_web_identity";repositoryArn:string;repositoryUri:string;clusterArn:string;serviceArn:string;familyArn:string};

export async function readCustomerExecutionPolicy(tx:Sql,scope:AwsBetaScope):Promise<CustomerExecutionPolicy|null>{
 if(!scope||!z.strictObject({workspaceId:id,projectId:id,environmentId:id}).safeParse(scope).success)return null;
 if(!await confirmAwsCustodyParity(tx,"customer-owned"))return null;
 const custody=await readCustomerReleaseWitness(tx,scope);if(!custody)return null;
 return policyFromWitness(tx,scope,custody);
}

/** Admin configuration aid only. Never supplied to an execution grant, observation, or effect. */
export async function readPristineCustomerCandidate(tx:Sql,scope:AwsBetaScope,chosen:string){
 if(!id.safeParse(chosen).success||!await confirmAwsCustodyParity(tx,'customer-owned'))return null;
 const rows=await tx.query<{v:unknown}>('select zenith_beta_customer.propose_bound_witness($1,$2,$3,$4) v',[scope.workspaceId,scope.projectId,scope.environmentId,chosen]);
 const custody=customerReleaseWitnessOf(scope,rows[0]?.v);if(rows.length!==1||!custody)return null;
 const p=await policyFromWitness(tx,scope,custody);return p?{policy:p,bindingVersion:custody.target.bindingVersion}:null;
}
async function policyFromWitness(tx:Sql,scope:AwsBetaScope,custody:CustomerReleaseWitness){
 const installed=await tx.query<{ok:boolean}>(`select exists(select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
 where n.nspname='zenith_beta_customer' and p.proname='execution_inputs' and pg_catalog.oidvectortypes(p.proargtypes)='text, text, text'
 and pg_catalog.has_schema_privilege(n.oid,'usage') and pg_catalog.has_function_privilege(p.oid,'execute')) as ok`);
 if(installed.length!==1||installed[0].ok!==true)return null;
 const rows=await tx.query<{input:unknown}>("select zenith_beta_customer.execution_inputs($1,$2,$3) as input",[scope.workspaceId,scope.projectId,scope.environmentId]);
 const value=frame.safeParse(rows.length===1?rows[0].input:null);if(!value.success)return null;
 const {policy:p,native:n,generation,custodyDigest}=value.data,t=custody.target;
 const targetDigest=digest({target:t,witness:custody.digest});
 if(custodyDigest!==targetDigest||t.accountId!==p.accountId||t.region!==p.region||t.connectionId!==p.connectionId||n.connectionId!==p.connectionId||
   p.observe.arn!==n.observe||p.deploy.arn!==n.deploy||p.bootstrapBuilder.arn!==n.bootstrapBuilder||p.secretWriter?.arn!==n.secretWriter||
   !p.targetGroupArn.startsWith(`arn:aws:elasticloadbalancing:${p.region}:${p.accountId}:targetgroup/`)||p.subnets[0]===p.subnets[1])return null;
 if(n.mode==="aws_assume_role"&&!p.control)return null;
 if(p.control){
  const [profile]=await tx.query<{control_account:string}>("select control_account from zenith_beta_customer.profile where singleton and status='active' for share");
  const controller=parseRoleArn(p.control.arn);if(!profile||!controller||controller.partition!=="aws"||controller.accountId!==profile.control_account||controller.accountId===p.accountId)return null;
 }
 const roles=[p.observe,p.deploy,p.bootstrapBuilder,p.isolatedBuilder,p.publisher,p.taskExecution,p.task,...(p.secretWriter?[p.secretWriter]:[])];
 const names=roles.map(r=>parseRoleArn(r.arn));
 if(names.some(r=>!r||r.accountId!==p.accountId||r.partition!=="aws")||new Set(names.map(r=>r!.name.toLowerCase())).size!==roles.length||new Set(roles.map(r=>r.roleId)).size!==roles.length)return null;
 const validUntil=new Date(Math.min(Date.parse(value.data.validUntil),Date.parse(custody.validUntil))).toISOString();
 if(Date.parse(validUntil)<=Date.now())return null;
 const prefix=`arn:aws:ecs:${p.region}:${p.accountId}`;
 return {...p,generation,scope:{...scope},mode:n.mode,validUntil,targetDigest,
  digest:digest({v:"customer-aws-execution/v1",scope,generation,targetDigest,policy:p,validUntil,mode:n.mode}),
  repositoryArn:`arn:aws:ecr:${p.region}:${p.accountId}:repository/${p.repositoryName}`,repositoryUri:`${p.accountId}.dkr.ecr.${p.region}.amazonaws.com/${p.repositoryName}`,
  clusterArn:`${prefix}:cluster/${p.cluster}`,serviceArn:`${prefix}:service/${p.cluster}/${p.service}`,familyArn:`${prefix}:task-definition/${p.taskFamily}`};
}


export async function allowsCustomerExecutionEgress(tx:Sql,input:import('../execution-config').ExecutionConfigScope,configDigest:string):Promise<boolean>{
 if(input.mode!=='customer-owned')return false;
 const p=await readCustomerExecutionPolicy(tx,{workspaceId:input.workspaceId,projectId:input.projectId,environmentId:input.environmentId});
 if(!p||p.accountId!==input.accountId||p.region!==input.region||!p.networkReviewDigest)return false;
 const {resolveConfigurationParts}=await import('../execution-config/private');
 const q=await resolveConfigurationParts(tx,input);
 return q.ok&&q.summary.configDigest===configDigest&&customerEgressQualified(p,q.runtime.egress);
}
