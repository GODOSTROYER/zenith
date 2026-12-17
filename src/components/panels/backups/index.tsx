"use client";

import { useState, type ReactNode } from "react";
import { Archive, ArrowRight, CheckCircle, ChevronRight, Database, History } from "lucide-react";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import type { PanelProps } from "@/components/panels/registry";
import { useProjectData } from "@/components/shell/project-context";
import { useShell } from "@/components/shell/shell-context";
import { roleAllows, roleReason, useRequiredRole } from "@/components/deploy/caller-role";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { useStubRead, useStubAction } from "@/components/screens/use-stub";
import { Button } from "@/components/ui/button";
import { PanelBody, PanelHeader, PanelSection, PanelFooter } from "@/components/ui/panel";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { resolvePolicies } from "@/lib/resources/manifest-v2";
import { backups } from "@/lib/stubs/backups";
import { money } from "@/lib/view/cost";
import { draftCopyName } from "@/lib/view/verified-backups";
import { VerifiedBackupsPanel } from "./verified";
import { backupView, priorBackupView, backupUtc, restorePreviewDestination, type BackupView } from "@/lib/view/backup-surface";

const TITLES: Record<BackupView,string>={list:"Backups",schedule:"Backup schedule",progress:"Creating a backup",restore:"Restore to a copy",copy:"Creating a copy",stopped:"Restore stopped",verify:"Verify and reconnect",switch:"Review switch",approval:"Production approval",verified:"Connection verified"};
const card="rounded-card border border-line bg-bg2 p-4";
const NOTE="Preview only. Backup and restore are not connected to a provider. No data, schedule, or connection will change.";
function Rows({rows}:{rows: ReadonlyArray<readonly [string,ReactNode]>}) {
  return <KeyValueList divided>{rows.map(([label,value])=><KeyValueRow key={label} label={label} value={value}/>)}</KeyValueList>;
}
function BackupPanelView({params,close}:PanelProps) {
  const {project,selectedEnv,selectedEnvId,changesets}=useProjectData();
  const {set,open}=usePanelRoute(); const {boot}=useShell();
  const manifest=project.workingManifest, resource=manifest.resources.find(r=>r.id===params.resource&&(r.kind==="postgres"||r.kind==="redis"));
  const rid=resource?.id??"", db=resource?.name??"database", envId=selectedEnvId;
  const svc=manifest.services.find(s=>manifest.bindings.some(b=>b.from===s.id && b.to===rid));
  const monthly=changesets[envId]?.cost?.currentMonthlyUsd;
  const requested=resolvePolicies(manifest).backup;
  const list=useStubRead(backups.list,envId,rid);
  const view=backupView(params.view); const points=list.data?.backups??[];
  const point=params.backup?points.find(b=>b.id===params.backup):points[0];
  const backupId=point?.id??"",restoreId="example-copy-"+(backupId||"none");
  const create=useStubAction(backups.create), saveSchedule=useStubAction(backups.setPolicy),cancel=useStubAction(backups.cancel);
  const restore=useStubAction(backups.restoreToCopy),cancelRestore=useStubAction(backups.cancelRestore),runChecks=useStubAction(backups.runCopyChecks);
  const discard=useStubAction(backups.discardCopy),send=useStubAction(backups.switchConnection),approve=useStubAction(backups.approveSwitch);
  const [when,setWhen]=useState<"02:00"|"14:00">("02:00"),[days,setDays]=useState<7|14>(7);
  const [ack,setAck]=useState(false); const role=useRequiredRole("deploy.approve","admin");
  const editor=useRequiredRole("deploy.apply","editor"); const readOnly=!roleAllows(boot,editor);
  const gate=readOnly?roleReason(boot,editor,"Changing a database"):undefined;
  const next=(v:BackupView,b?:string)=>{setAck(false);set({view:v==="list"?undefined:v,backup:v==="list"||v==="schedule"?undefined:b??backupId});};
  const back=()=>view==="list"?close():next(priorBackupView(view));
  const h=<PanelHeader variant="task" title={TITLES[view]} onBack={back} breadcrumb={[project.name,selectedEnv?.name??"Environment",db]}/>;
  if(!resource||!selectedEnv)return <>{h}<PanelBody><PanelSection title="Choose a database" description="Backups are shown for a Postgres or Redis resource in the selected environment.">{manifest.resources.filter(r=>r.kind==="postgres"||r.kind==="redis").map(r=><Button key={r.id} icon={<Database/>} onClick={()=>open("backups",{resource:r.id})}>{r.name}</Button>)}<Button onClick={close}>Back to canvas</Button></PanelSection></PanelBody></>;
  if(list.loading)return <>{h}<PanelBody><p role="status">Loading recovery points…</p></PanelBody></>;
  if(!point && view!=="list" && view!=="schedule") return <>{h}<PanelBody><PanelSection title="Recovery point not found" description="Select a recovery point belonging to this database."><Button onClick={()=>next("list")}>Back to backups</Button></PanelSection></PanelBody></>;
  const copyName=draftCopyName(db,manifest)??db+"-restore";
  const primary=(label:string, click:()=>void|Promise<void>, why?:string)=><Button variant="primary" disabled={!!why||readOnly} disabledReason={why??gate} onClick={()=>void click()}>{label}</Button>;
  const secondary=(label:string,click:()=>void|Promise<void>)=><Button onClick={()=>void click()}>{label}</Button>;
  let title:string=TITLES[view],desc:string|undefined,body:ReactNode,left:ReactNode=secondary("Back",back),right:ReactNode;
  const pointText=backupUtc(point?.at); const size=point?`${(point.sizeBytes/(1024**3)).toFixed(1)} GB`:"Unknown";
  const total=typeof monthly==="number"?money(monthly,{perMonth:true})+" est.":"Not estimated";
  if(view==="list"){
    title=db;desc="Backup and recovery";
    body=<><div className={card}><p className="text-sm text-ink-mute">Last successful backup</p><p className="mt-1 font-semibold">No verified backup reported</p></div>
        <button className="my-4 flex w-full items-center justify-between gap-2 border-y border-line py-4 text-left" onClick={()=>next("schedule")}><span><strong>Automatic backups</strong><span className="block text-sm text-ink-mute">Manifest requests {requested}. A request is not proof of a backup.</span></span><ChevronRight size={18}/></button>
        <PanelSection title="Restore to a copy" action={<span className="text-xs text-ink-mute">UTC</span>} description="Select an example recovery point to inspect the flow."><ul className="divide-y divide-line">{points.map(p=><li key={p.id}><button className="flex w-full min-h-12 items-center gap-3 py-2 text-left" onClick={()=>next("restore",p.id)}><History size={18}/><span className="flex-1 text-sm">{backupUtc(p.at)}<small className="block text-ink-mute">{p.tier==="archived"?"Archived":"Automatic"}</small></span><span className="text-xs">{(p.sizeBytes/(1024**3)).toFixed(1)} GB</span><ChevronRight size={15}/></button></li>)}</ul></PanelSection></>;
    left=secondary("Done",close);right=primary("Preview backup",async()=>{await create.run(envId,rid);next("progress");});
  }else if(view==="schedule"){
    desc="Choose a time and retention period for the example schedule.";
    body=<><fieldset><legend className="font-semibold">Daily backup time (UTC)</legend>{(["02:00","14:00"] as const).map(t=><label key={t} className="my-2 flex items-center gap-3 rounded-ctl border border-line p-3 text-sm"><input type="radio" name="backup-time" checked={when===t} onChange={()=>setWhen(t)}/>{t} UTC</label>)}</fieldset>
      <fieldset className="mt-4"><legend className="font-semibold">Keep backups for</legend>{([7,14] as const).map(n=><label key={n} className="my-2 mr-4 inline-flex items-center gap-2"><input type="radio" name="retention" checked={days===n} onChange={()=>setDays(n)}/>{n} days</label>)}</fieldset><Rows rows={[["Daily at",when+" UTC"],["Retention",days+" days"],["Storage estimate","Not estimated"]]}/></>;
    left=secondary("Cancel",back);right=primary("Save schedule",async()=>{await saveSchedule.run(envId,rid,{dailyAtUtc:when,retentionDays:days});});
  }else if(view==="progress"){
    desc="Preview of an on-demand backup. No snapshot is running.";
    body=<><div className={card}><Archive size={20}/><strong>Saving a snapshot</strong><p className="text-sm text-ink-mute">Example progress · snapshot</p></div><Rows rows={[["Database",db],["Previous recovery point",pointText]]}/></>;
    left=secondary("Backups",()=>next("list"));right=primary("Cancel preview",async()=>{await cancel.run(envId,backupId);next("list");});
  }else if(view==="restore"){
    desc="The app keeps using the original database.";
    body=<><div className={card}><p className="text-sm text-ink-mute">Recovery point · {size}</p><strong>{pointText}</strong></div><Rows rows={[["Source",db],["New database",copyName],["Location",selectedEnv.region??"Not set"],["Test copy","Not estimated"],["Current project estimate",total]]}/><p className="mt-4 text-sm text-ink-mute">Changes made after this recovery point would not be included.</p></>;
    right=primary("Preview create copy",async()=>{await restore.run(envId,rid,{backupId,newName:copyName});next(restorePreviewDestination(point?.tier==="archived"));});
  }else if(view==="copy"||view==="stopped"){
    desc=view==="stopped"?"In this example the archived backup timed out. The original database is unchanged.":"Preview of copying the selected recovery point. No database is being provisioned.";
    body=<><div className={card}><Database size={20}/><strong>{view==="stopped"?"Archived backup timed out":"Restoring "+db}</strong></div><Rows rows={[["From",pointText],["To",copyName],["Original database",db]]}/></>;
    left=secondary("Backups",()=>next("list"));right=view==="stopped"?primary("Review restore",()=>next("restore")):secondary("Preview ready copy",()=>next("verify"));
    if(view==="copy") body=<>{body}<Button className="mt-3" disabled={readOnly} disabledReason={gate} onClick={async()=>{await cancelRestore.run(envId,restoreId);next("list");}}>Cancel preview</Button></>;
  }else if(view==="verify"){
    desc="Test the restored copy before moving the app.";
    body=<><div className={card}><p className="flex gap-2 items-center">{svc?.name??"No connected service"}<ArrowRight size={15}/>{copyName}</p></div><Rows rows={[["Live database",db],["Recovery point",pointText],["API checks","Not tested"]]}/><p className="mt-4 text-sm text-ink-mute">Run a read-only query before switching. Checks are unavailable for real databases.</p></>;
    left=secondary("Discard preview",async()=>{await discard.run(envId,restoreId);next("list");});right=primary("Preview checks",async()=>{await runChecks.run(envId,restoreId,svc?.id??"");next("switch");},!svc?"A bound service is required to review a connection switch.":undefined);
  }else if(view==="switch"){
    desc=svc ? svc.name+" / Example database connection" : "No connected service";
    body=<><Rows rows={[["Current",db],["After switch",copyName],["Recovery point",pointText],["Project estimate",total]]}/><p className="my-4 text-sm">Newer changes stay in the original database. No connection can be switched from this preview.</p>
      <label className="flex gap-3 items-start rounded-ctl border border-line p-3 text-sm"><input type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/>I understand the app would use data from the selected backup.</label></>;
    right=primary("Preview approval",async()=>{if(!ack||!svc)return;await send.run(envId,{serviceId:svc.id,fromResourceId:rid,toResourceId:restoreId,acknowledged:true});next("approval");},!svc?"A bound service is required.":!ack?"Acknowledge the recovery point to continue.":undefined);
  }else if(view==="approval"){
    desc="Approval preview. No production request was submitted.";
    body=<><Rows rows={[["Requested by","Example operator"],["Recovery point",pointText],["New database",copyName],["Current database",db]]}/><p className="mt-4 text-sm">A real switch would require an authorized reviewer. The app remains connected to its original database.</p></>;
    left=secondary("Close approval preview",()=>next("list"));right=primary("Review as owner",async()=>{await approve.run(envId,restoreId);next("verified");},!roleAllows(boot,role)?roleReason(boot,role,"Reviewing a switch"):undefined);
  }else{
    desc="Example of a completed switch, not a live result.";body=<><div className={card}><CheckCircle size={20}/><p className="font-semibold">Read and write checks passed in this example</p></div><Rows rows={[["Example target",copyName],["Previous database",db],["Recovery point",pointText],["Project estimate",total]]}/><p className="mt-4 text-sm">No actual backup, verification, approval or switch took place.</p></>;
    left=secondary("Backups",()=>next("list"));right=secondary("Return to canvas",close);
  }
  return <>{h}<PanelBody><div className="mb-4 flex items-center justify-between gap-2"><p className="text-xs text-ink-mute">{db} / {selectedEnv.name}</p><ExampleDataChip label={NOTE}/></div>
    <PanelSection title={title} description={desc}>{body}</PanelSection><p role="note" className="mt-5 rounded-ctl bg-inset p-3 text-xs text-ink-mute">{NOTE}</p></PanelBody><PanelFooter secondary={left} primary={right}/></>;
}

export default function BackupsPanel(props:PanelProps) {
  const {selectedEnvId,selectedEnv,project}=useProjectData();
  const {boot}=useShell();
  const connection=boot?.connections?.find(c=>c.id===selectedEnv?.connectionId&&c.workspaceId===project.workspaceId);
  if (connection?.provider!=="sandbox" && connection?.provider!=="localstack") {
    return <VerifiedBackupsPanel key={selectedEnvId} {...props} connection={connection}/>;
  }
  return <BackupPanelView key={[selectedEnvId,props.params.resource,props.params.view,props.params.backup].join(":")} {...props}/>;
}
