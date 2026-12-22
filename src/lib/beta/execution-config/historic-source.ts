/** An execution's previous commit is not the current draft. Only an already
 * verified, published operation's native immutable capsule may prove this recipe.
 * Reading the capsule is not a substitute for rechecking the active GitHub grant. */
import {z} from 'zod';
import type {Sql} from '@/lib/controlplane/types';
import {digest} from '@/lib/controlplane/digest';
import {requirementsSchema} from '@/lib/sources/github/execution-requirements';
import {githubBuildRepository} from '@/lib/view/github-build-draft';
import type {StagedGithubSourceWitness} from '@/lib/sources/github/release-source-witness';
import type {ExecutionConfigScope} from './private';
const id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/),v=z.number().int().positive().max(Number.MAX_SAFE_INTEGER),h=z.string().regex(/^[a-f0-9]{64}$/);
const fixed=z.object({v:z.literal(1),source:z.object({bindingId:id,bindingVersion:v,sourceVersion:v,repositoryId:v,appId:id,installationId:v,repository:z.string().max(140),branch:z.string().max(250),root:z.string().max(250),contextDir:z.string().max(250)}),
 requirements:requirementsSchema,runtime:z.record(z.string(),z.unknown()),manifestDigest:h,requirementsDigest:h,secretSetDigest:h,configDigest:h});
type Row={capsule:unknown;capsule_digest:string;manifest:unknown;manifest_digest:string;requirements_digest:string;secret_set_digest:string;config_digest:string;serving_account:string;serving_region:string;serving_mode:string};
export type RetainedOperation={operationId:string;revisionId:string};
export async function readHistoricSource(tx:Sql,i:ExecutionConfigScope,ref:RetainedOperation,recipe:{repo:string;ref:string;dockerfile:string;contextDir?:string;contextDigest:string}){
 try{
 if(![ref.operationId,ref.revisionId,i.workspaceId,i.projectId,i.environmentId,i.serviceId].every(x=>id.safeParse(x).success))return null;
 const rows=await tx.query<Row>(`select c.capsule,c.capsule_digest,rm.manifest,r.manifest_digest,r.requirements_digest,r.secret_set_digest,r.config_digest,
 se.native_target->>'accountId' serving_account,se.native_target->>'region' serving_region,se.native_target->>'mode' serving_mode
 from zenith_execution.requests r join zenith_execution.publications p on p.operation_id=r.operation_id
 join zenith_execution.serving_evidence se on (se.workspace_id,se.project_id,se.environment_id,se.deployment_id,se.revision_id,se.operation_id,se.receipt_digest)=
 (r.workspace_id,r.project_id,r.environment_id,r.deployment_id,r.revision_id,r.operation_id,p.receipt_digest)
 join zenith_execution.restore_capsules c on (c.operation_id,c.receipt_digest)=(r.operation_id,p.receipt_digest)
 join public.revision_manifests rm on (rm.workspace_id,rm.revision_id)=(r.workspace_id,r.revision_id)
 where (r.workspace_id,r.project_id,r.environment_id,r.operation_id,r.revision_id,r.service_id,r.commit_sha,r.source_digest,r.mode,r.region)=($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
 and r.state='verified' and se.artifact_digest=r.artifact_digest for share of r,p,se,c,rm`,
 [i.workspaceId,i.projectId,i.environmentId,ref.operationId,ref.revisionId,i.serviceId,i.commitSha,i.sourceDigest,i.mode,i.region]);
 if(rows.length!==1)return null;const x=rows[0],c=fixed.safeParse(x.capsule);
 if(!c.success||digest(x.capsule)!==x.capsule_digest||digest(x.manifest)!==x.manifest_digest||digest(i.manifest)!==x.manifest_digest||x.serving_account!==i.accountId||x.serving_region!==i.region||x.serving_mode!==i.mode)return null;
 const cap=c.data,g=cap.source,requirements=cap.requirements;
 if(cap.manifestDigest!==x.manifest_digest||cap.requirementsDigest!==x.requirements_digest||cap.configDigest!==x.config_digest||cap.secretSetDigest!==x.secret_set_digest||requirements.state!=='complete'||digest(requirements)!==x.requirements_digest||
  githubBuildRepository(recipe.repo)!==g.repository||recipe.ref!==i.commitSha||(recipe.contextDir??'')!==g.contextDir)return null;
 const witness:StagedGithubSourceWitness={format:'zenith.staged-github-source.v1',workspaceId:i.workspaceId,projectId:i.projectId,serviceId:i.serviceId,...g,commitSha:i.commitSha,dockerfile:recipe.dockerfile,contextDigest:recipe.contextDigest,requirements};
 if(digest(witness)!==i.sourceDigest)return null;
 const grant=await tx.query(`select 1 from platform.github_project_sources a join platform.github_source_bindings b on (a.workspace_id,a.binding_id)=(b.workspace_id,b.binding_id)
 where (a.workspace_id,a.project_id,a.binding_id,b.version,a.version,b.repository_id,b.app_id,b.installation_id,lower(b.owner||'/'||b.repo),a.ref,a.root,a.context_dir)=($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
 and b.revoked_at is null and b.name_current and a.detached_at is null for share of b,a`,
 [i.workspaceId,i.projectId,g.bindingId,g.bindingVersion,g.sourceVersion,g.repositoryId,g.appId,g.installationId,g.repository,g.branch,g.root,g.contextDir]);
 return grant.length===1?{witness,expected:{requirementsDigest:x.requirements_digest,configDigest:x.config_digest,secretSetDigest:x.secret_set_digest,runtimeDigest:digest(cap.runtime)}}:null;
 }catch{return null;}
}
