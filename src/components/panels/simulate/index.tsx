"use client";
import { useEffect,useRef,useState } from "react";
import { useRouter } from "next/navigation";
import { Play, ArrowRight } from "lucide-react";
import styles from "./simulation.module.css";
import { draftSummary, sourceSummary, validationSummary } from "./scenario-context";
import { useSelectedEnv } from "@/components/screens/project-data";
import { useStagedEdit } from "@/components/canvas/use-staged-edit";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import type { PanelProps } from "@/components/panels/registry";
import { GimbalNoteCard } from "@/components/gimbal/gimbal-note-card";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { PanelHeader,PanelBody,PanelFooter,PanelSection } from "@/components/ui/panel";
import { EstimateBlock } from "@/components/ui/estimate-block";
import { KeyValueList,KeyValueRow } from "@/components/ui/key-value";
import { Stepper } from "@/components/ui/stepper";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { useShell } from "@/components/shell/shell-context";
import { fmtUsd } from "@/lib/format";
import { type ActionPlan } from "@/lib/actions/core";
import { TRAFFIC_CASES, scalableService, suggestScale } from "@/lib/view/guide-sim-evidence";
import { preview,runSimulation,scalingPreviewBinding,type SimulationInput,type SimulationReport } from "@/lib/client/guide-sim-run";
import { dependentNames,phaseOf,subjectOf,returnToReview,replicasOf,type Subject } from "@/lib/view/guide-sim-model";

interface ScreenProps extends PanelProps { set:(p:Record<string,string|undefined>)=>void }
const NAME:Record<Subject,string>={scale:"API scaling","first-deploy":"First deployment",draft:"Current draft",release:"Production release"};
export function SimulationScreen({params,close,set}:ScreenProps){
 const {data,env,projectId,slug}=useSelectedEnv(),shell=useShell(),router=useRouter();
 const subject=subjectOf(params.subject),phase=phaseOf(params.view||params.step), scale=subject==="scale",manifest=data.project.workingManifest;
 const choices=manifest.services.filter(scalableService);
 const suggested=suggestScale(choices,params.service);
 const selectedId=params.service || suggested?.serviceId || (choices.length===1 ? choices[0].id : undefined);
 const svc=scale ? choices.find(s=>s.id===selectedId) : manifest.services[0];
 const from=svc?.replicas??0,to=replicasOf(params.replicas,from);
 const traffic=TRAFFIC_CASES.find(o=>o.value===params.traffic)??TRAFFIC_CASES[0];
 const factor=traffic.factor,scenario=params.scenario==="timeout"?"timeout":"pass";
 const change=env?data.changesets[env.id]:undefined;
 const readyIssues=data.workingIssues.filter(i=>i.level==="error").length;
 const neighbors=dependentNames(svc?.id||"",manifest.bindings,[...manifest.services,...manifest.resources]);
 const input:SimulationInput={subject,projectId,envId:env?.id||"",serviceId:svc?.id,serviceName:svc?.name||"service",from,to,factor,scenario,neighbors,attention:readyIssues,draftHash:data.manifestHash,deployedRevisionId:env?.deployedRevisionId};
 // Depend on the actual scenario, not the fresh objects returned by each poll.
 const identity=JSON.stringify(input), [quote,setQuote]=useState<ActionPlan|null>(null),[report,setReport]=useState<SimulationReport|null>(null),[error,setError]=useState(""),[progress,setProgress]=useState(0);
 const [retry,setRetry]=useState(0);
 const completed=useRef(""),handle=useRef<AbortController|null>(null),routeSet=useRef(set);
 useEffect(()=>{routeSet.current=set;},[set]);
 const edit=useStagedEdit("ops.scaleService",{serviceId:svc?.id,replicas:to,previewBinding:scalingPreviewBinding(env?.id||"",data.manifestHash,env?.deployedRevisionId)},{scope:{environmentId:env?.id,projectId},onApplied:()=>router.push(returnToReview(slug,"scale",env?.id))});
 const impossible=!env ? "Set up an environment before running a simulation.":scale && !svc ? (choices.length?"Choose a managed service from the working draft.":"No managed web service or worker can be scaled from this draft.") : "";
 const previousScope=useRef("");
 useEffect(()=>{
   if(previousScope.current!==identity){completed.current="";setReport(null);setQuote(null);}
   previousScope.current=identity;
   if(impossible)return;
   if(phase==="results" && completed.current===identity)return;
   const c=new AbortController();const input=JSON.parse(identity) as SimulationInput;handle.current=c;setError("");setProgress(0);
   const run=async()=>{
     if(phase==="setup"){setReport(null);completed.current="";setQuote(null);
       const next=await preview(input,c.signal);if(!c.signal.aborted)setQuote(next);return;}
     const r=await runSimulation(input,c.signal,n=>{if(!c.signal.aborted)setProgress(n);});if(c.signal.aborted)return;
     setReport(r);setQuote(r.plan);completed.current=identity;
     if(phase==="running")routeSet.current({view:"results",step:undefined});
   };void run().catch((e:unknown)=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:"Could not read this plan.");});
   return ()=>c.abort();
 },[identity,phase,impossible,retry]);
 const setStep=(view:string)=>{handle.current?.abort();set({view,step:undefined});};
 const current=change?(scale?change.projectedMonthlyUsd:(change.cost?.currentMonthlyUsd??change.projectedMonthlyUsd-change.totalCostDeltaUsd)):null;
 const delta=quote?.blocked||report?.providerBlock ? null : quote?.costDeltaUsd??(scale?null:change?.totalCostDeltaUsd??null);
 const next=current!==null && delta!==null?current+delta:null;
 const block=quote?.blocked||report?.providerBlock;
 if(phase==="running" && !error && !impossible) return <div className={styles.running}>
   <div role="status" aria-live="polite"><h2 tabIndex={-1} data-panel-heading className="text-base font-semibold">{scale?"Simulating traffic":"Checking the draft"}</h2>
   <p className="mt-1 text-sm text-ink-mute">{scale?"Comparing the proposed replica count and traffic.":"Reviewing cost and dependencies."}</p>
   <progress aria-label="Simulation progress" className="mt-3 h-2 w-full accent-signal" value={progress} max={2}/></div>
   <Button variant="quiet" onClick={()=>setStep("setup")}>Stop</Button></div>;
 const title=phase==="setup"?(scale?"Simulate a change":"Simulate changes"):phase==="running"?"Simulation in progress":"Simulation results";
 const knownRealPolicy=env?.policies.approvalRequired;
 return <><PanelHeader variant="task" title={title} breadcrumb={[data.project.name,env?.name||"No environment","Simulation"]}/>
 <PanelBody className="space-y-5 pt-4">
 <p className="text-sm text-ink-mute">Production unchanged. No deployment, resources or charges are created by this simulation.</p>
 {scale && choices.length>0 && phase==="setup" && <PanelSection title="Service">
   <Select aria-label="Service to simulate" placeholder="Choose a service" value={svc?.id??""}
      options={choices.map(s=>({value:s.id,label:s.name}))}
      onChange={event=>{edit.reset();set({service:event.target.value,replicas:undefined,view:"setup"});}}/>
 </PanelSection>}
 {impossible?<Callout tone="warn">{impossible}</Callout>:<>
 {phase==="setup"&&block&&<Callout tone="warn">{block}</Callout>}
 {error && <Callout tone="err"><p>{error}</p><Button variant="link" onClick={()=>setRetry(n=>n+1)}>Retry preview</Button></Callout>}
 {phase==="setup" && <>
  {scale ? <><PanelSection title={svc ? "Scale "+svc.name : "Scale the service"}><p className="mb-3 text-sm text-ink-mute">Compare the working draft’s replica count and estimated cost.</p><div className="flex items-center justify-between rounded-card border border-line p-4"><span className="text-sm">{from} replicas <ArrowRight aria-hidden className="inline h-4 w-4"/></span><Stepper value={to} onChange={n=>set({replicas:String(n)})} min={1} max={10} label="Proposed replicas"/></div></PanelSection>
    <PanelSection title="Traffic to simulate"><SegmentedControl label="Traffic to simulate" options={[...TRAFFIC_CASES]} value={traffic.value} onChange={v=>set({traffic:v})} block/>
      <p className="mt-2 text-sm text-ink-mute" data-provenance="assumption">Traffic is an assumption, not measured. A service request rate is not available for this environment.</p>
    </PanelSection></> :
   <><PanelSection title={NAME[subject]}><KeyValueList divided>
     <KeyValueRow label="Project" value={data.project.name}/>
     {subject==="first-deploy" ? <><KeyValueRow label="Service" value={svc?.name||"No service in the draft"}/><KeyValueRow label="Source" value={sourceSummary(svc)}/></>
      : subject==="draft" ? <><KeyValueRow label="Draft" value={draftSummary(change)}/><KeyValueRow label="Details" value={change?.items[0]?.explanation||"No staged change to summarize."}/></>
      : <><KeyValueRow label="Release" value={env?.name||"No target"}/><KeyValueRow label="Validation" value={validationSummary(readyIssues)}/></>}
     </KeyValueList></PanelSection>
     {subject==="release" ? <PanelSection title="Who can approve this release?"><p className="text-sm text-ink-mute">{knownRealPolicy?"This environment requires approval. Review checks to see the applicable release policy.":"No required approval is configured for this environment."} This simulation leaves approvals unchanged.</p></PanelSection>
      : <PanelSection title="Scenario"><SegmentedControl label="Scenario" value={scenario} onChange={v=>set({scenario:v})} options={[{value:"pass",label:"Pass checks"},{value:"timeout",label:"Time out"}]} block/><p className="mt-2 text-sm text-ink-mute">{scenario==="pass"?"See the result if the service passes its checks.":"See the result if the service times out during checks."}</p></PanelSection>}
    </>}
  </>}
 {(phase==="running"||phase==="results"&&!report&&!error)&&<div role="status" aria-live="polite" className="rounded-card border border-line p-5">
    <h3 className="font-semibold">{scale?"Simulating traffic":"Checking the draft"}</h3><p className="mt-1 text-sm text-ink-mute">{progress ? "Reading the projected outcome.":"Reading the current plan and estimate."}</p>
    <progress aria-label="Simulation progress" className="mt-4 w-full accent-signal" value={progress} max={2}/></div>}
 {phase==="results" && report&&<>
  {block&&<Callout tone="warn"><b>Deployment blocked</b><p>{block}</p></Callout>}
  {report.plan.warnings.map(w=><Callout key={w} tone="warn" compact>{w}</Callout>)}
  {report.projection && <PanelSection title="Estimated CPU usage">
     {report.projection.source==="unavailable" ? <p className="text-sm text-ink-mute" data-provenance="unavailable">{report.projection.reason}</p> :
       <div data-provenance="model"><p className="mb-2 text-lg font-semibold">{report.projection.current}% → {report.projection.atCapacity ? "100%+" : report.projection.projected+"%"}</p>
       <p className="text-sm text-ink-mute">{report.projection.assumption}</p>
       <p className="mt-2 text-xs text-ink-mute">Baseline: {report.projection.providerSource} · {new Date(report.projection.observedAt).toLocaleString()}</p></div>}
   </PanelSection>}
  {subject==="release"&&<PanelSection title="Release draft"><p className="mb-1 font-medium">{validationSummary(readyIssues)}</p><p className="text-sm text-ink-mute">Review checks and permissions before deploying. This simulation leaves approvals unchanged.</p></PanelSection>}
  {subject!=="release" && report.outcome && !block && <PanelSection title={scenario==="timeout"?"If checks time out":"If checks pass"}>
    {report.outcome.status==="unavailable" ? <p className="text-sm text-ink-mute" data-provenance="unavailable">{report.outcome.reason}</p> :
      <div data-provenance="hypothetical"><p className="text-sm">{report.outcome.summary}</p>
      <ol className="mt-3 space-y-2 text-sm">{report.outcome.steps.map(s=><li key={s.phase} className="flex justify-between gap-3"><span>{s.phase} ({s.count})</span><span>{s.projection}</span></li>)}</ol></div>}
   </PanelSection>}
  {report.phases.length>0&&<p className="text-xs text-ink-mute">Provider plan: {report.phases.join(" → ")}</p>}
 </>}
 {phase!=="running"&&<PanelSection title={phase==="results" && !scale ? "Estimated monthly cost if deployed" : "Monthly estimate"}><EstimateBlock current={current===null?"Unavailable":fmtUsd(current)+"/mo"} currentLabel={scale?"Working draft":"Current"} afterLabel={scale?"After change":"After deployment"} after={next===null?"Unavailable":fmtUsd(next)+"/mo"} change={delta===null?undefined:(delta>=0?"+":"−")+fmtUsd(Math.abs(delta))+"/mo"} changeTone={delta===null||delta===0?"neutral":delta>0?"increase":"decrease"}
 note={block?"Estimate unavailable for this preview.":quote?"Estimate only. This preview won’t start servers or change your bill.":error?"Plan estimate unavailable.":"Reading the plan estimate…"}/></PanelSection>}
 {phase==="results"&&report&&<><GimbalNoteCard meta={<span className="text-xs text-ink-mute" data-provenance="plan">Plan and configuration</span>}>{report.note}</GimbalNoteCard><details className="text-sm text-ink-mute"><summary className="min-h-10 cursor-pointer py-2 font-medium text-signal-text">Learn more</summary><p>The cost comparison comes from this project’s working draft and target environment. Traffic and verification outcomes are assumptions. Gimbal’s note follows the plan and selected draft, not live telemetry.</p></details></>}
 {edit.preview && <Callout tone={edit.preview.blocked?"warn":"info"}><b>Review draft change</b><p>{edit.preview.summary}</p><p>{edit.preview.blocked || "Only the working draft changes. Nothing is deployed."}</p></Callout>}
 {edit.error&&<Callout tone="err">{edit.error.message}</Callout>}
 </>}
 </PanelBody><PanelFooter secondary={<Button variant="quiet" onClick={phase!=="setup"?()=>{edit.reset();setStep("setup");}:close}>{phase==="running"?"Stop":phase==="results"?(subject==="release"?"Setup":"Edit scenario"):"Cancel"}</Button>}
 primary={impossible?undefined:phase==="setup"?<Button variant="primary" icon={<Play size={15}/>} disabled={!!error||!quote||!!block} disabledReason={error||block||"Waiting for the estimate"} onClick={()=>setStep("running")}>Run simulation</Button>:phase==="results"&&report?
 (scale ? edit.preview?<Button variant="primary" disabled={!!edit.preview.blocked} disabledReason={edit.preview.blocked} busy={edit.applying} onClick={()=>void edit.apply()}>Stage &amp; review</Button>:
 <Button variant="primary" disabled={!!block||shell.boot?.role==="viewer"||to===from} disabledReason={block|| (to===from?"Choose a different replica count.":"Requires Developer access.")} busy={edit.planning} onClick={()=>void edit.plan()}>Review changes</Button>:
 <Button variant="primary" onClick={()=>router.push(returnToReview(slug,subject,env?.id))}>{subject==="release"?"Review checks":"Back to review"}</Button>):undefined}
 start={phase==="results"&&report?<Button variant="link" onClick={()=>{edit.reset();completed.current="";setStep("running");}}>Run again</Button>:undefined}/></>;
}
export default function SimulatePanel(p:PanelProps){const route=usePanelRoute();return <SimulationScreen {...p} set={route.set}/>;}
