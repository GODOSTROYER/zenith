"use client";
import {useLayoutEffect,useRef,useState} from "react";
import {ArrowLeft} from "lucide-react";
import {PageLayout} from "@/components/flow/page-layout";
import {LinkButton,OutcomeHeader} from "@/components/deploy/run/outcome";
import {useProjectHref} from "@/components/shell/use-project-href";
import {useShell} from "@/components/shell/shell-context";
import {BetaReleaseObservations} from "@/components/deploy/run/beta-release-observation";
import {HeldReleaseAction} from "@/components/deploy/run/held-release-action";
import {focusInspectionDestination,type InspectionIntent} from "@/components/deploy/run/inspection-intent";
import type {DeploymentRunScope} from "@/components/deploy/run/use-deployment-run";
import {holdRecordState,holdTitle} from "@/lib/view/held-release-state";
import type {Deployment} from "@/lib/domain/types";

/** This record belongs to an intentionally non-dispatchable workflow. Never enter the generic run, retry or outcome views. */
export function HeldReleaseView({deployment:d,scope,intent,refresh}:{deployment:Deployment;scope:DeploymentRunScope;intent?:InspectionIntent;refresh:()=>void}){
 const href=useProjectHref(), {boot}=useShell(),heading=useRef<HTMLHeadingElement>(null),recordState=holdRecordState(d);
 const [reportedReleased,setReportedReleased]=useState(false);
 const state=recordState==="held"&&reportedReleased?"released":recordState;
 useLayoutEffect(()=>{if(intent)focusInspectionDestination(heading.current);},[intent]);
 const actor=boot?.user?.id,role=boot?.role;
 const authenticated=actor===scope.principalId&&boot?.workspace.id===scope.workspaceId&&(role==="editor"||role==="admin");
 const where={workspaceId:scope.workspaceId,principalId:scope.principalId,projectId:d.projectId,environmentId:d.environmentId};
 return <PageLayout width="narrow">
   <OutcomeHeader tone="idle" headingId={intent==="log"?"deployment-log":intent==="recovery"?"deployment-recovery":"deployment-summary"} headingRef={heading} title={holdTitle[state]}
     sentence={state==="uncertain"?"The stored records disagree. No live release or recovery is confirmed.":state==="released"?"The reservation ended before an AWS deployment started.":"This reservation has not started a build or deployed anything to AWS."}/>
   {state!=="uncertain"&&intent==="recovery"&&<p className="mb-4 text-sm text-ink-mute">A local hold has no deployment to roll back.</p>}
   {state==="held"&&authenticated&&<HeldReleaseAction key={JSON.stringify([actor,role,where,d.id,d.revisionId])} scope={where} deploymentId={d.id} revisionId={d.revisionId} onReleased={()=>setReportedReleased(true)} onChanged={refresh}/>}
   {state!=="uncertain"&&<BetaReleaseObservations subject={{projectId:d.projectId,environmentId:d.environmentId,deploymentId:d.id,revisionId:d.revisionId}}/>}
   <LinkButton href={href("deploys",{env:d.environmentId})} icon={<ArrowLeft aria-hidden="true"/>}>Back to deployment history</LinkButton>
 </PageLayout>;
}
