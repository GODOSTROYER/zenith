/** Read-only evaluation from the canonical catalog + policy engine. The same native proposal is
 * rechecked independently by the existing execution broker before Temporal start and approval consumption.
 */
import type {Sql} from '@/lib/controlplane/types';
import {digest} from '@/lib/controlplane/digest';
import {evaluate} from '@/lib/capabilities/evaluate';
import {capability} from '@/lib/capabilities/catalog';
import {PlatformBrokerStore} from '@/lib/capabilities/platform-store';
import {CredentialGrantSigner} from '@/lib/capabilities/credential-signer';
import {loadPolicyEngine,type EnvironmentClass} from '@/lib/policy';
import {dbNow,deny} from './common';
import type {ExecutionScope,ExecutionSubject} from './contracts';

export async function canonicalReleasePolicy(tx:Sql,s:ExecutionSubject,scope:ExecutionScope,envClass:EnvironmentClass,region:string){
 const sc={workspaceId:s.workspaceId,projectId:scope.projectId,environmentId:scope.environmentId};
 const timestamp=await dbNow(tx);
 const evald=await evaluate({store:new PlatformBrokerStore(tx),policy:()=>loadPolicyEngine(),signer:new CredentialGrantSigner({}),clock:{now:()=>new Date(timestamp)},
  roles:{resolve:async(p,w)=>{if(p.kind!=='user'||w!==s.workspaceId||p.id!==s.actorId)return {role:'none'};
   const [member]=await tx.query<{role:'admin'|'editor'|'viewer'}>('select role from public.members where workspace_id=$1 and id=$2 for share',[w,p.id]);return {role:member?.role??'none'};}},
  scopes:{resolve:async requested=>digest(requested)===digest(sc)?{scope:sc,environment:{id:scope.environmentId,class:envClass,provider:'aws',region}}:null}},
 {def:capability('deployment.deploy'),principal:{kind:'user',id:s.actorId,name:'Workspace member'},scope:sc,risk:'high'});
 const d=evald.decision;
 if(d.outcome==='deny'||d.outcome==='require_approval'&&(!d.approval||!Number.isSafeInteger(d.approval.count)||d.approval.count<1||d.approval.count>32))return deny('denied');
 const required=d.outcome==='require_approval'?d.approval:undefined;
 // Even when policy permits the requester as a reviewer, the new dedicated confirmation surface requires another actual human.
 const summary=required?{requiredCount:required.count,minRole:required.minRole,separateReviewer:true as const}:undefined;
 return {evaluation:evald,summary,stableDigest:digest({v:'explicit-policy-evaluation.v1',version:evald.evaluated.policyVersion,
  request:evald.input.request,principal:evald.input.principal,environment:evald.input.environment,workspacePolicy:evald.input.workspacePolicy,
  outcome:d.outcome,reasons:d.reasons.map(x=>x.code),required:summary??null})};
}
