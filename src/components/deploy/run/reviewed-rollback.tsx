'use client';
import {usePathname} from 'next/navigation';
import {projectSlugOf} from '@/components/shell/destinations';
import {ExecutionRequest} from '@/app/(product)/p/[slug]/setup/review/execution-request';

type Scope={workspaceId:string;principalId:string;projectId:string;environmentId:string;currentDeploymentId:string;currentRevisionId:string};
/** Mounted only for a currently verified serving record with independently retained predecessor.
 * A fresh, read-only canonical check still must prove exact retained compatibility; this record is not authority. */
export function ReviewedRollback({scope}:{scope:Scope}){
 const {currentDeploymentId,currentRevisionId,...selection}=scope;
 const slug=projectSlugOf(usePathname())??'';
 return <ExecutionRequest scope={selection} gateOpen envName="This environment" slug={slug} rollbackFrom={{currentDeploymentId,currentRevisionId}}/>;
}
