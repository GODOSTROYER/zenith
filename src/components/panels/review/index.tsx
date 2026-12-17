"use client";
import { useEffect,useRef,useState } from "react";
import { useRouter } from "next/navigation";
import { GitBranch,Plus,Play } from "lucide-react";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { useProjectData } from "@/components/shell/project-context";
import { useShellOptional } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { PanelBody,PanelHeader,PanelFooter } from "@/components/ui/panel";
import { ChangesReview } from "@/components/deploy/changes-review";
import { PlanFirst } from "@/components/inspector/plan-first";
import type { PanelProps } from "@/components/panels/registry";
import { money } from "@/lib/view";
import { hostingOf,draftScopeLine,discardDisabledReason } from "@/lib/view/service-flows-review";
import { Group,Row } from "../service/panel-parts";
export default function ReviewChanges({params,close}:PanelProps){
 const p=useProjectData(),sh=useShellOptional()?.boot,r=usePanelRoute(),nav=useRouter();const [discard,setDiscard]=useState<{projectId:string;environmentId:string;environmentName:string;expectedHash:string;expectedRevisionId:string|null}|null>(null);
 const env=p.selectedEnv,cs=p.changesets[p.selectedEnvId],revId=env?.deployedRevisionId;
 const emptyWouldLoseDeployedBaseline=!revId && p.environments.some(e=>e.deployedRevisionId||e.activeDeploymentId);
 const host=hostingOf(env,sh?.connections?.find(c=>c.id===env?.connectionId)?.provider,cs?.cost);const isPlan=params.view==="plan";
 const planRef=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(isPlan&&planRef.current){planRef.current.focus({preventScroll:true});planRef.current.scrollIntoView({block:"nearest"});}},[isPlan]);
 const current=cs?(cs.cost?.currentMonthlyUsd??cs.projectedMonthlyUsd-cs.totalCostDeltaUsd):0;const canDiscard=discardDisabledReason(sh?.role,cs?.items.length??0) ?? (emptyWouldLoseDeployedBaseline?"Choose a deployed environment to review a discard.":undefined);
 const deploy=(id:string)=>nav.push("/p/"+encodeURIComponent(p.project.slug)+"/deploys/"+encodeURIComponent(id)+"?env="+encodeURIComponent(p.selectedEnvId));
 return <><PanelHeader variant="page" title="Review changes" breadcrumb={[p.project.name,env?.name??"Project"]} action={<Button variant="link" size="sm" icon={<Play size={13}/>} onClick={()=>r.open("simulate")}>Simulate changes</Button>}/><PanelBody className="space-y-5 pt-4">
 {cs&&cs.items.length?<><Group title="Draft" action={<Button variant="ghost" size="sm" icon={<Plus size={14}/>} onClick={()=>r.open("add-service")}>Add another service</Button>}><div className="text-xs text-ink-mute">{draftScopeLine(env?.name)}</div>{cs.items.map((c,i)=><div key={c.nodeId+":"+i} className="flex items-start gap-3 border-b border-line py-2 text-sm"><GitBranch size={17}/><div><b>{c.explanation}</b><p className="text-xs text-ink-mute">{c.op} · {c.nodeType}</p></div></div>)}</Group>
 <Group title="Hosting"><Row name="Provider">{host.provider??"Not set"}</Row><Row name="Region">{host.region??"Not set"}</Row></Group>
 <Group title="Monthly estimate"><div className="grid grid-cols-2 gap-3 rounded-card border border-line p-3 text-sm"><div className="text-ink-mute">Current<br/><strong className="text-ink">{money(current,{perMonth:true})}</strong></div><div className="text-ink-mute">After deployment<br/><strong className="text-ink">{money(cs.projectedMonthlyUsd,{perMonth:true})}</strong></div></div><Row name="Change">{money(cs.totalCostDeltaUsd,{sign:true,perMonth:true})}</Row></Group>
 {cs.warnings.map(w=><p role="status" className="text-sm text-warn" key={w}>{w}</p>)}
 {discard&&<Group title="Discard project draft?"><p className="text-sm text-ink-mute">{discard.expectedRevisionId?`This replaces the project-wide working copy with the revision selected from ${discard.environmentName}.`:"This clears the working copy of a project that has never been deployed."} It does not change running infrastructure.</p><PlanFirst actionId="project.editReviewedDraft" scope={{projectId:discard.projectId,environmentId:discard.environmentId}} input={{operation:"discard",projectId:discard.projectId,environmentId:discard.environmentId,expectedRevisionId:discard.expectedRevisionId,expectedHash:discard.expectedHash}} label="Review discard" confirmName={p.project.name} onDone={close}/><Button variant="ghost" size="sm" onClick={()=>setDiscard(null)}>Cancel discard</Button></Group>}
 {isPlan&&<div ref={planRef} tabIndex={-1} aria-label="Deployment plan"><Group title="Deployment plan"><ChangesReview changeset={cs} onDeployed={deploy}/></Group></div>}</>:<Group title="No draft changes"><p className="text-sm text-ink-mute">The working copy matches this environment. Add a service or edit a node to start a change.</p><Button onClick={()=>r.open("add-service")}>Add service</Button></Group>}</PanelBody><PanelFooter start={cs?.items.length?<Button variant="ghost" size="sm" disabled={!!canDiscard||!env} disabledReason={canDiscard} onClick={()=>env&&setDiscard({projectId:p.project.id,environmentId:env.id,environmentName:env.name,expectedHash:p.manifestHash,expectedRevisionId:revId??null})}>Discard</Button>:null} secondary={<Button onClick={close}>Keep draft</Button>} primary={cs?.items.length?<Button variant="primary" onClick={()=>{if(!isPlan)r.set({view:"plan"});else{r.set({view:undefined})}}}>{isPlan?"Back to summary":"Review deployment"}</Button>:null}/></>;
}
