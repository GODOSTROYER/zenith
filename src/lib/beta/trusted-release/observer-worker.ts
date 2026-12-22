import {ECSClient} from "@aws-sdk/client-ecs";
import {ElasticLoadBalancingV2Client} from "@aws-sdk/client-elastic-load-balancing-v2";
import {S3Client} from "@aws-sdk/client-s3";
import {CloudWatchLogsClient} from "@aws-sdk/client-cloudwatch-logs";
import {STSClient,GetCallerIdentityCommand} from "@aws-sdk/client-sts";
import type {AwsCredentialIdentityProvider} from "@smithy/types";
import {storeServingCapsule} from "./capsule";
import {readRollbackRuntimeForOperation} from "./recovery";
import {observerInstalled,openObserverSession,observerEndpoint,exactObserverSession} from "./observer-session";
import type {Sql} from "@/lib/controlplane/types";
import type {StageClaim,StageOutcome,ExecutionStageAdapter} from "../execution-protocol/contracts";
import type {ObservePorts,ServeBinding,PendingProbe,ServingProof} from "./types";
import {servingAuthority} from "./authority";
import {bindingDigest,observeServing,startServingObservation} from "./observer";
import {readAwsNativeView,probeAwsIngress} from "./aws-native";
import {readAlbAudit} from "./ingress-audit";
import {registerObservedRuntimeStreams,pollRuntimeStreams} from "./journal";
export type ObservationCredentials=(b:Readonly<ServeBinding>)=>Promise<AwsCredentialIdentityProvider|null>;
/** No fallback to the default AWS identity chain: a known enrolled observer identity is mandatory for the read. */
async function withAws<T>(b:ServeBinding,broker:ObservationCredentials,body:(ports:ObservePorts,logs:CloudWatchLogsClient)=>Promise<T>):Promise<T|null>{
 const credentials=await broker(b);if(typeof credentials!=="function")return null;const region=b.target.region,config={credentials,maxAttempts:2};
 const sts=new STSClient({...config,...observerEndpoint(region,"sts")}),ecs=new ECSClient({...config,...observerEndpoint(region,"ecs")}),elb=new ElasticLoadBalancingV2Client({...config,...observerEndpoint(region,"elasticloadbalancing")}),s3=new S3Client({...config,...observerEndpoint(region,"s3"),forcePathStyle:true,followRegionRedirects:false}),logs=new CloudWatchLogsClient({...config,...observerEndpoint(region,"logs")});
 try{const id=await sts.send(new GetCallerIdentityCommand({}),{abortSignal:AbortSignal.timeout(8000)});if(!exactObserverSession({roleArn:b.ingress.observerRoleArn,roleId:b.ingress.observerRoleId,accountId:b.target.accountId,region},"zenith-observe-"+b.claim.claimId,id))return null;
 return await body({native:x=>readAwsNativeView(ecs,elb,x),probe:(x,root)=>probeAwsIngress(elb,x,root),audit:(x,p)=>readAlbAudit(s3,x,p)},logs);
 }finally{sts.destroy();ecs.destroy();elb.destroy();s3.destroy();logs.destroy();}
}
const absent:StageOutcome={kind:"unknown"};
const scoped=(b:ServeBinding)=>[b.claim.operationId,b.claim.claimId,b.claim.generation,bindingDigest(b)];
async function readState(tx:Sql,c:StageClaim){
 const b=await servingAuthority(tx,c);if(!b)return null;
 const [proof]=await tx.query<{receipt_digest:string}>(`select receipt_digest from zenith_execution.serving_evidence where operation_id=$1 and claim_id=$2 and generation=$3 and binding_digest=$4
 and observed_at>clock_timestamp()-interval '90 seconds' for share`,scoped(b));
 const [row]=await tx.query<{pending:PendingProbe}>(`select pending from zenith_execution.ingress_probes where operation_id=$1 and claim_id=$2 and generation=$3 and binding_digest=$4
 and sampled_at>clock_timestamp()-interval '15 minutes' for share`,scoped(b));
 return {b,pending:row?.pending,receipt:proof?.receipt_digest};
}
async function saveProof(tx:Sql,b:ServeBinding,p:ServingProof,pending:PendingProbe):Promise<string|null>{
 const current=await servingAuthority(tx,b.claim);if(!current||bindingDigest(current)!==bindingDigest(b))return null;
 const c=b.claim;const r=await tx.query<{receipt_digest:string}>(`insert into zenith_execution.serving_evidence(operation_id,workspace_id,project_id,environment_id,deployment_id,revision_id,claim_id,generation,operation_fence,review_digest,
 artifact_digest,binding_digest,receipt_digest,proof,native_target) select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::text::jsonb,$17::text::jsonb where
 $15::timestamptz between clock_timestamp()-interval '45 seconds' and clock_timestamp()+interval '1 second'
 and exists(select 1 from zenith_execution.ingress_probes where operation_id=$1 and claim_id=$7 and generation=$8 and binding_digest=$12 and trace_root=$16)
 on conflict(operation_id) do nothing returning receipt_digest`,
 [c.operationId,c.workspaceId,c.projectId,c.environmentId,c.deploymentId,c.revisionId,c.claimId,c.generation,c.operationFence,c.reviewDigest,c.artifactDigest,p.bindingDigest,p.receiptDigest,JSON.stringify(p),p.evidenceAt,pending.probe.root,JSON.stringify(b.target)]);
 if(r.length){const [op]=await tx.query<{intent:string}>("select coalesce(to_jsonb(r)->>'intent','deploy') intent from zenith_execution.requests r where operation_id=$1 for share",[c.operationId]);
 const old=op?.intent==="rollback"?await readRollbackRuntimeForOperation(tx,c):null;
 if(!op||op.intent==="rollback"&&!old||!await storeServingCapsule(tx,b,p.receiptDigest,old?.capsule))throw Error("Verified retention capsule unavailable");
 await registerObservedRuntimeStreams(tx,b,pending);return p.receiptDigest;}
 const [old]=await tx.query<{receipt_digest:string}>("select receipt_digest from zenith_execution.serving_evidence where operation_id=$1 and claim_id=$2 and generation=$3 and binding_digest=$4 and observed_at>clock_timestamp()-interval '90 seconds'",scoped(b));
 return old?.receipt_digest??null;
}
async function run(db:Sql,c:StageClaim,broker:ObservationCredentials):Promise<StageOutcome>{
 try{const s=await db.tx(tx=>readState(tx,c));if(!s)return absent;if(s.receipt)return {kind:"observed",receiptDigest:s.receipt};
 const b=s.b;
 return await withAws(b,broker,async (ports,logs)=>{
   let pending=s.pending;
   if(!pending){
    const sample=await startServingObservation(b,ports);if(!sample)return absent;
    const native=await db.tx(async tx=>{
      const again=await servingAuthority(tx,c);if(!again||bindingDigest(again)!==bindingDigest(b))return null;
      await tx.query(`insert into zenith_execution.ingress_probes(operation_id,claim_id,generation,binding_digest,trace_root,pending)
      values($1,$2,$3,$4,$5,$6::text::jsonb) on conflict(operation_id,claim_id,generation) do nothing`,[...scoped(b),sample.probe.root,JSON.stringify(sample)]);
      const stored=(await readState(tx,c))?.pending;if(stored)await registerObservedRuntimeStreams(tx,b,stored);return stored??null;
    });if(!native)return absent;pending=native;
   }
   await pollRuntimeStreams(db,c,logs,async tx=>{const current=await servingAuthority(tx,c);return current&&bindingDigest(current)===bindingDigest(b)?current.target:null;});
   const proof=await observeServing(b,ports,pending);if(!proof)return absent;
   const receipt=await db.tx(tx=>saveProof(tx,b,proof,pending));return receipt?{kind:"observed" as const,receiptDigest:receipt}:absent;
 })??absent;
 }catch{return absent;}
}
export const createServingStageAdapter=(db:Sql,broker:ObservationCredentials):ExecutionStageAdapter=>({execute:c=>run(db,c,broker),observe:c=>run(db,c,broker)});

/** Opt-in private reader. The token file is a fixed operator-mounted workload identity, not a URL or browser-provided secret. */
export async function createServingStageAdapterForWorker(db:Sql,workerIdentity:string):Promise<ExecutionStageAdapter|null>{
 if(!await observerInstalled()||!/^[A-Za-z0-9._:-]{1,128}$/.test(workerIdentity))return null;
 const broker:ObservationCredentials=async b=>{
 const c=b.claim,q=[c.workspaceId,c.projectId,c.environmentId,c.mode,workerIdentity,c.providerPolicyDigest];
 const ok=await db.tx(async tx=>await servingAuthority(tx,c)&&(await tx.query("select 1 from zenith_execution.policies where workspace_id=$1 and project_id=$2 and environment_id=$3 and mode=$4 and worker_identity=$5 and provider_policy_digest=$6 and enabled and valid_until>clock_timestamp() for share",q)).length===1);
 return ok?openObserverSession({roleArn:b.ingress.observerRoleArn,roleId:b.ingress.observerRoleId,accountId:b.target.accountId,region:b.target.region},"zenith-observe-"+c.claimId):null;
 };
 return createServingStageAdapter(db,broker);
}
