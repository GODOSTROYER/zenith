import {digest} from '@/lib/controlplane/digest';
import type {ExecutionRef,StageClaim} from '../execution-protocol/contracts';
/** Match the immutable original six-field Temporal workflow input. Purpose, audience, expiry
 * and stage are checked separately against 0041 and must never replace the start argument. */
export function customerWorkflowRef(c:ExecutionRef):ExecutionRef{
 return {workspaceId:c.workspaceId,projectId:c.projectId,environmentId:c.environmentId,operationId:c.operationId,deploymentId:c.deploymentId,revisionId:c.revisionId};
}

export function customerStageAudience(c:StageClaim,write:boolean){
 const capability=write?'deployment.deploy':'infrastructure.observe';
 const scopeDigest=digest(['customer-stage-grant.v1',c,capability]);return {capability,scopeDigest,audience:'customer-stage:'+scopeDigest};
}
