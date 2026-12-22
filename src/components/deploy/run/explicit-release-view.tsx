"use client";
import {ReviewedExecutionApproval} from "@/components/deploy/run/reviewed-approval";
import {ReviewedRollback} from "@/components/deploy/run/reviewed-rollback";
import {useState} from "react";
import {useShell} from "@/components/shell/shell-context";
import {useJson} from "@/lib/client/api";
import type {Deployment} from "@/lib/domain/types";
import {PageLayout} from "@/components/flow/page-layout";
import {journalId} from "@/lib/view/deployment-log-journal";
import type {recordedRelease} from "@/lib/beta/trusted-release/recorded";
type Data=NonNullable<Awaited<ReturnType<typeof recordedRelease>>>;
const summary:Record<Data["state"]|"approval_pending",string>={approval_pending:"Awaiting independent approval",queued:"Queued for release",starting:"Starting the release worker",running:"Release in progress",reconciliation_required:"Release needs inspection",cancelled:"Request cancelled",verified:"Release verified"};
const names={build:"Build",publish:"Image",provision:"Configuration",rollout:"Rollout",verify:"HTTPS verification"};
const restoreNames={...names,build:"Prior build record",publish:"Retained image"};
const statuses={"not-started":"Not started",claimed:"In progress",uncertain:"Needs inspection",observed:"Recorded"};
export function ExplicitReleaseView({deployment:d}:{deployment:Deployment}){
 const {boot,error}=useShell(),ws=boot?.workspace.id,actor=boot?.user?.id,role=boot?.role;
 if(error||!journalId(ws)||!journalId(actor)||!role||!["admin","editor","viewer"].includes(role)||d.guidedReviewHeld||d.executionProtocol!=="explicit-v1"||![d.operationId,d.environmentId,d.projectId,d.revisionId,d.id].every(journalId))return <PageLayout width="narrow"><h1>Release evidence unavailable</h1></PageLayout>;
 const s={workspaceId:ws,principalId:actor,role,projectId:d.projectId,environmentId:d.environmentId,deploymentId:d.id,revisionId:d.revisionId,operationId:d.operationId!};
 return <Scoped key={JSON.stringify(s)} scope={s}/>;
}
function Scoped({scope:s}:{scope:Record<string,string>}){
 const [source,setSource]=useState<"build"|"runtime">("runtime"),[after,setAfter]=useState(0);
 const q=new URLSearchParams({workspace:s.workspaceId,principal:s.principalId,project:s.projectId,env:s.environmentId,revision:s.revisionId,operation:s.operationId,source,after:String(after)});
 const {data,loading,error,refresh}=useJson<{scope:Record<string,string>;page:{source:string;after:number};result:Data}>("/api/deployments/"+encodeURIComponent(s.deploymentId)+"/verified-release?"+q,30000);
 const r=!error&&data&&Object.entries(s).every(([k,v])=>data.scope?.[k]===v)&&data.page?.source===source&&data.page.after===after&&data.result?.journal?.kind===source?data.result:null;
 return <PageLayout width="narrow"><div className="flex items-center justify-between gap-3"><h1 className="text-2xl font-semibold">{r?summary[r.state]:"Deployment evidence"}</h1><button type="button" className="ui-button" onClick={()=>void refresh()}>Refresh evidence</button></div>
 {!r?<p role="status" className="mt-4 text-ink-mute">{loading?"Checking saved evidence…":"Evidence unavailable for this release."}</p>:<>
 <p className="mt-2 text-sm text-ink-mute">{r.mode==="customer-owned"?"Your AWS account":"Zenith-managed AWS"}</p>
 {String(r.state)==="approval_pending"&&r.canReviewApproval&&(s.role==="admin"||s.role==="editor")&&<ReviewedExecutionApproval scope={{workspaceId:s.workspaceId,principalId:s.principalId,projectId:s.projectId,environmentId:s.environmentId,deploymentId:s.deploymentId,revisionId:s.revisionId,operationId:s.operationId}}/>}
 <ol aria-label="Release milestones" className="my-5 divide-y divide-border">{r.steps.map(x=><li key={x.stage} className="flex items-center justify-between py-2"><span>{(r.intent==="rollback"?restoreNames:names)[x.stage]}</span><span className="text-ink-mute">{x.retained?"Retained; not rebuilt":statuses[x.state]}</span></li>)}</ol>
 <section aria-label="Serving evidence"><h2 className="font-semibold">Public endpoint</h2>{r.serving.state==="unverified"?<p>Not verified for this revision.</p>:<p>Independently verified <time dateTime={r.serving.observedAt}>{new Date(r.serving.observedAt!).toUTCString()}</time>. {r.serving.state==="last-verified"&&r.serving.url&&/^https:\/\/[a-z0-9.-]+$/.test(r.serving.url)?<a className="underline" rel="noreferrer" target="_blank" href={r.serving.url}>Open last verified origin</a>:"A different revision is now recorded."}</p>}</section>
 <section aria-label="Runtime observation" className="my-5"><h2 className="font-semibold">Runtime observation</h2><p>{r.monitoring?.state==="matching-task-set"?r.monitoring.count+" matching running task"+(r.monitoring.count===1?"":"s")+" observed.":r.monitoring?"The last read did not confirm the running task set.":"No independent runtime sample recorded."} {r.monitoring&&<time dateTime={r.monitoring.at}>{new Date(r.monitoring.at).toUTCString()}</time>}</p></section>
 <section aria-label="Provider output" className="my-5"><h2 className="font-semibold">Provider output</h2><div className="my-2 flex gap-3">{(["build","runtime"] as const).map(k=><button className="ui-button" key={k} aria-pressed={k===source} onClick={()=>{setSource(k);setAfter(0);}}>{k==="build"?"Sealed build output":"Runtime task logs"}</button>)}</div>
 <p className="text-sm text-ink-mute">{r.journal.state==="unavailable"?r.intent==="rollback"&&source==="build"&&r.steps.some(x=>x.stage==="build"&&x.retained)?"No new build ran for this rollback.":"No verified source is recorded.":r.journal.state==="partial"?"Bounded, partial capture.":r.journal.state==="collecting"?"Last captured runtime entries.":"Retained build output."}{r.journal.checkedAt?" Checked "+new Date(r.journal.checkedAt).toUTCString()+".":""}</p>
 <ol aria-label="Recorded entries" className="mt-2 space-y-1">{r.journal.entries.map(l=><li className="font-mono text-xs break-all" key={l.seq}><time>{l.at}</time>{" "}{l.message}</li>)}</ol>
 {r.journal.after!==null&&<button className="ui-button mt-2" onClick={()=>setAfter(r.journal.after!)}>Next entries</button>}{after>0&&<button className="ui-button mt-2" onClick={()=>setAfter(0)}>First entries</button>}</section>
 {r.serving.state==="last-verified"&&r.recovery==="retained-recheck-required"&&(s.role==="admin"||s.role==="editor")&&<ReviewedRollback scope={{workspaceId:s.workspaceId,principalId:s.principalId,projectId:s.projectId,environmentId:s.environmentId,currentDeploymentId:s.deploymentId,currentRevisionId:s.revisionId}}/>}
 <details><summary>Recovery and cleanup</summary><p>{r.recovery==="retained-recheck-required"?"The previous release is retained. Rollback requires a current image, secret-version and compatibility check.":r.recovery==="no-predecessor"?"No previous revision was recorded.":"The previous revision has no verified retention record."} {r.cleanup.resources==="assets-retained"?"The inventory recorded remaining assets.":r.cleanup.resources==="absence-recorded"?"The inventory recorded no attributable assets.":"Cleanup is unconfirmed."} {r.cleanup.inventoryAt&&<>Inventory as of <time dateTime={r.cleanup.inventoryAt}>{new Date(r.cleanup.inventoryAt).toUTCString()}</time>. </>}{r.cleanup.billing.state==="final-attributed"?"Finalized statement: $"+(r.cleanup.billing.amountMilliUsd/1000).toFixed(3)+" through "+new Date(r.cleanup.billing.through).toUTCString()+".":"Final charges are unconfirmed."}</p></details></>}</PageLayout>;
}
