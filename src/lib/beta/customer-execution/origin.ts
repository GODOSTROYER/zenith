/** An approved rollback selects the PREVIOUS serving publication, not an arbitrary older
 * image. A previously restored publication may itself have adopted its initial image. Find
 * that provider-issued origin without replacing the selected capsule, configuration or approval.
 * Private immutable receipts only; never a current branch, environment pointer or mutable tag.
 */
import type {Sql} from '@/lib/controlplane/types';
import {digest} from '@/lib/controlplane/digest';
export type CustomerOriginScope={workspaceId:string;projectId:string;environmentId:string;sourceDigest:string;targetDigest:string;providerPolicyDigest:string;configDigest:string;secretSetDigest:string;requirementsDigest:string;artifactDigest:string;serviceId:string;commitSha:string;manifestDigest:string;region:string;accountId:string;repositoryUri:string};
export type PublishedRef={operationId:string;revisionId:string};
type Row={depth:number;publication_id:string;intent:'rollback'|'deploy';operation_id:string;revision_id:string;deployment_id:string;restore_operation_id:string|null;restore_revision_id:string|null;retained_artifact_digest:string|null;retained_approval_digest:string|null;build_provenance:string;publish_provenance:string;build_receipt:string;publish_receipt:string;observed_build:string|null;observed_publish:string|null};
const ref=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_:=.-]{0,159}$/.test(v);
const hash=(v:unknown):v is string=> typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const same=(a:PublishedRef,b:PublishedRef)=>a.operationId===b.operationId&&a.revisionId===b.revisionId;
// Kept in exact parity with the persisted 0041 receipts created by takeExecutionStage. Never
// turn a retained row into a provider observation, even if the digest happens to identify A.
const adoption=(r:Row,stage:'build'|'publish')=>digest({format:'zenith.retained-stage.v1',operation:r.operation_id,revision:r.revision_id,stage,source:r.restore_operation_id,original:r.restore_revision_id,receipt:r.retained_approval_digest,artifact:r.retained_artifact_digest});
export function customerOriginClosure(selected:PublishedRef,artifact:string,rows:readonly Row[],exclude?:string){
 if(!ref(selected.operationId)||!ref(selected.revisionId)||!/^sha256:[a-f0-9]{64}$/.test(artifact)||rows.length<1||rows.length>8)return null;
 const seen=new Set<string>(),seenRevs=new Set<string>();let next=selected,last:bigint|null=null;
 for(const [i,r] of rows.entries()){
  const current={operationId:r.operation_id,revisionId:r.revision_id};if(!same(next,current)||r.depth!==i+1||current.operationId===exclude||!ref(r.deployment_id)||seen.has(current.operationId)||seenRevs.has(current.revisionId)||!/^\d{1,20}$/.test(r.publication_id))return null;
  seen.add(current.operationId);seenRevs.add(current.revisionId);const pub=BigInt(r.publication_id);if(pub<=BigInt(0)||last!==null&&pub>=last)return null;last=pub;
  if(!hash(r.build_receipt)||!hash(r.publish_receipt))return null;
  if(r.intent==='deploy')return i===rows.length-1&&r.restore_operation_id===null&&r.restore_revision_id===null&&r.retained_artifact_digest===null&&r.retained_approval_digest===null&&
   r.build_provenance==='provider'&&r.publish_provenance==='provider'&&r.build_receipt===r.observed_build&&r.publish_receipt===r.observed_publish?{...current,deploymentId:r.deployment_id}:null;
  if(r.intent!=='rollback'||!ref(r.restore_operation_id)||!ref(r.restore_revision_id)||!hash(r.retained_approval_digest)||r.retained_artifact_digest!==artifact||
   r.build_provenance!=='retained'||r.publish_provenance!=='retained'||r.observed_build!==null||r.observed_publish!==null||
   r.build_receipt!==adoption(r,'build')||r.publish_receipt!==adoption(r,'publish'))return null;
  next={operationId:r.restore_operation_id,revisionId:r.restore_revision_id};
 }
 return null;
}
export async function readCustomerPublishedOrigin(tx:Sql,s:CustomerOriginScope,selected:PublishedRef,exclude?:string){
 if(!ref(selected.operationId)||!ref(selected.revisionId))return null;
 const rows=await tx.query<Row>(`with recursive lineage(op,rev,depth,visited) as (
 select $4::text,$5::text,1,array[$4::text] union all
 select hop.restore_operation_id,hop.restore_revision_id,lineage.depth+1,lineage.visited||hop.restore_operation_id
 from lineage join zenith_execution.requests hop on (hop.workspace_id,hop.project_id,hop.environment_id,hop.operation_id,hop.revision_id)=($1,$2,$3,lineage.op,lineage.rev)
 where hop.state='verified' and hop.mode='customer-owned' and hop.intent='rollback' and lineage.depth<8 and not (hop.restore_operation_id=any(lineage.visited)))
 select l.depth,p.id::text publication_id,q.intent,q.operation_id,q.revision_id,q.deployment_id,q.restore_operation_id,q.restore_revision_id,q.retained_artifact_digest,q.retained_approval_digest,
 b.provenance build_provenance,m.provenance publish_provenance,b.receipt_digest build_receipt,m.receipt_digest publish_receipt,ob.receipt_digest observed_build,om.receipt_digest observed_publish
 from lineage l join zenith_execution.requests q on (q.workspace_id,q.project_id,q.environment_id,q.operation_id,q.revision_id)=($1,$2,$3,l.op,l.rev)
 join zenith_execution.publications p on p.operation_id=q.operation_id
 join zenith_execution.serving_evidence v on (v.workspace_id,v.project_id,v.environment_id,v.operation_id,v.deployment_id,v.revision_id,v.receipt_digest,v.artifact_digest,v.review_digest)=(q.workspace_id,q.project_id,q.environment_id,q.operation_id,q.deployment_id,q.revision_id,p.receipt_digest,q.artifact_digest,q.review_digest)
 join zenith_execution.stage_attempts b on b.operation_id=q.operation_id and b.stage='build' and b.state='observed'
 join zenith_execution.stage_attempts m on m.operation_id=q.operation_id and m.stage='publish' and m.state='observed'
 left join zenith_beta_customer.execution_observations ob on (ob.workspace_id,ob.project_id,ob.environment_id,ob.operation_id,ob.deployment_id,ob.revision_id,ob.stage,ob.claim_id,ob.generation)=(q.workspace_id,q.project_id,q.environment_id,q.operation_id,q.deployment_id,q.revision_id,'build',b.claim_id,b.generation)
 left join zenith_beta_customer.execution_observations om on (om.workspace_id,om.project_id,om.environment_id,om.operation_id,om.deployment_id,om.revision_id,om.stage,om.claim_id,om.generation)=(q.workspace_id,q.project_id,q.environment_id,q.operation_id,q.deployment_id,q.revision_id,'publish',m.claim_id,m.generation)
 where q.state='verified' and q.mode='customer-owned' and
 (q.source_digest,q.target_digest,q.provider_policy_digest,q.config_digest,q.secret_set_digest,q.requirements_digest,q.artifact_digest,q.service_id,q.commit_sha,q.manifest_digest,q.region,
 v.native_target->>'accountId',v.native_target->>'region',v.native_target->>'mode',v.native_target->>'repositoryUri',v.native_target->>'imageDigest')=
 ($6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$16,'customer-owned',$18,$12)
 order by l.depth for share of q,p,v,b,m`,
 [s.workspaceId,s.projectId,s.environmentId,selected.operationId,selected.revisionId,s.sourceDigest,s.targetDigest,s.providerPolicyDigest,s.configDigest,s.secretSetDigest,s.requirementsDigest,s.artifactDigest,s.serviceId,s.commitSha,s.manifestDigest,s.region,s.accountId,s.repositoryUri]);
 return customerOriginClosure(selected,s.artifactDigest,rows,exclude);
}
