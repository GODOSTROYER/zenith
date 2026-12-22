import {z} from "zod";
import type {Sql} from "@/lib/controlplane/types";
import {digest} from "@/lib/controlplane/digest";
import {requirementsSchema} from "@/lib/sources/github/execution-requirements";
import {readReviewedGithubSource} from "@/lib/sources/github/release-source-witness";
import {resolveConfigurationParts} from "../execution-config/private";
import type {ServeBinding} from "./types";

const id=z.string().regex(/^[a-zA-Z0-9][\w.:-]{0,159}$/),sha=z.string().regex(/^[a-f0-9]{64}$/);
const envKey=z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,127}$/);
const base=z.strictObject({port:z.number().int().min(1).max(65535),healthPath:z.string().regex(/^\/[A-Za-z0-9._/-]{0,139}$/),variables:z.array(z.strictObject({key:envKey,value:z.string().min(1).max(2048)})).max(32),
 secrets:z.array(z.strictObject({key:envKey,targetArn:z.string().min(8).max(530),targetVersion:z.string().regex(/^[a-zA-Z0-9_-]{32,64}$/)})).max(32),
 egress:z.array(z.strictObject({kind:z.enum(["postgres","supabase-auth"]),host:z.string().max(250),port:z.union([z.literal(443),z.literal(5432)]),policyReceipt:sha})).max(2)});
export const capsuleSchema=z.strictObject({v:z.literal(1),runtime:base,source:z.strictObject({bindingId:id,bindingVersion:z.number().int().positive(),sourceVersion:z.number().int().positive(),contextDir:z.string().max(250),
 repositoryId:z.number().int().positive(),appId:id,installationId:z.number().int().positive(),repository:z.string().min(3).max(140),branch:z.string().max(250),root:z.string().max(250)}),
 requirements:requirementsSchema,requirementsDigest:sha,configDigest:sha,secretSetDigest:sha,manifestDigest:sha});
export type RestoreCapsule=z.infer<typeof capsuleSchema>;
export async function storeServingCapsule(tx:Sql,b:ServeBinding,receipt:string,restored?:RestoreCapsule){
 const c=b.claim;const [r]=await tx.query<{service_id:string;commit_sha:string;manifest_digest:string;manifest:{services?:{id:string;source:Parameters<typeof readReviewedGithubSource>[1]["source"]}[]}}>(
 "select r.service_id,r.commit_sha,r.manifest_digest,m.manifest from zenith_execution.requests r join public.revision_manifests m on (m.workspace_id,m.revision_id)=(r.workspace_id,r.revision_id) where (r.operation_id,r.workspace_id,r.project_id,r.environment_id,r.revision_id,r.deployment_id)=($1,$2,$3,$4,$5,$6) for share of r,m",
 [c.operationId,c.workspaceId,c.projectId,c.environmentId,c.revisionId,c.deploymentId]);
 if(!r||digest(r.manifest)!==r.manifest_digest)return false;
 let cap:RestoreCapsule|undefined=restored;
 if(!cap){const source=r.manifest?.services?.find(x=>x.id===r.service_id)?.source;if(!source)return false;
 const sourceRow=await readReviewedGithubSource(tx,{workspaceId:c.workspaceId,projectId:c.projectId,serviceId:r.service_id,source},{expectedDigest:c.sourceDigest});
 if(!sourceRow.ok||sourceRow.witness.requirements?.state!=="complete")return false;const w=sourceRow.witness;
 const cfg=await resolveConfigurationParts(tx,{...c,serviceId:r.service_id,commitSha:r.commit_sha,manifest:r.manifest,region:b.target.region,accountId:b.target.accountId});if(!cfg.ok)return false;
 const {validUntil:_,...runtime}=cfg.runtime;void _;
 cap=capsuleSchema.parse({v:1,source:{bindingId:w.bindingId,bindingVersion:w.bindingVersion,sourceVersion:w.sourceVersion,repositoryId:w.repositoryId,appId:w.appId,installationId:w.installationId,repository:w.repository,branch:w.branch,root:w.root,contextDir:w.contextDir},requirements:w.requirements,
 runtime,manifestDigest:r.manifest_digest,requirementsDigest:cfg.summary.requirementsDigest,configDigest:cfg.summary.configDigest,secretSetDigest:cfg.summary.secretSetDigest});}
 if(digest(cap.requirements)!==cap.requirementsDigest||cap.manifestDigest!==r.manifest_digest||cap.configDigest!==c.configDigest||cap.secretSetDigest!==c.secretSetDigest||cap.requirementsDigest!==c.requirementsDigest)return false;
 const key=digest(cap);await tx.query("insert into zenith_execution.restore_capsules(operation_id,receipt_digest,capsule_digest,capsule) values($1,$2,$3,$4::text::jsonb) on conflict do nothing",[c.operationId,receipt,key,JSON.stringify(cap)]);
 return (await tx.query("select 1 from zenith_execution.restore_capsules where operation_id=$1 and receipt_digest=$2 and capsule_digest=$3 for share",[c.operationId,receipt,key])).length===1;
}
