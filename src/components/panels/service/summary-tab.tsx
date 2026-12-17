"use client";
import { useState } from "react";
import Link from "next/link";
import { Activity, ArrowRight, ChartNoAxesCombined, List, Plus } from "lucide-react";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { ServiceMark } from "@/components/marks";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { useStubRead } from "@/components/screens/use-stub";
import { Button } from "@/components/ui/button";
import { PanelBody,PanelFooter } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { TimeAgo } from "@/components/ui/time-ago";
import { metrics } from "@/lib/stubs/metrics";
import { money,nodeDisplayName,serviceKindOf,serviceMonthlyUsd } from "@/lib/view";
import { recordedServiceVersion } from "@/lib/view/observed-operations";
import { RestartHistory } from "./restart-history";
import { FailedHealth } from "./failed-health";
import { Group,NavRow,Row,Stage } from "./panel-parts";
import type { ServiceNodeContext } from "./use-service-node";

export function SummaryTab({ctx}:{ctx:ServiceNodeContext;close:()=>void}) {
 const route=usePanelRoute(); const [add,setAdd]=useState(false); const [other,setOther]=useState("");
 const target=ctx.nodeId; const isService=ctx.target.type==="service";const env=ctx.env?.id??"";
 const usage=useStubRead(metrics.current,env,target,{name:ctx.nodeName}); const outgoing=ctx.manifest.bindings.filter(b=>b.from===target||b.to===target);
 const options=(isService?[...ctx.manifest.services,...ctx.manifest.resources]:ctx.manifest.services).filter(n=>n.id!==target&&!outgoing.some(b=>b.from===(isService?target:n.id)&&b.to===(isService?n.id:target)));
 const sev=ctx.health?.services[target]; const version=recordedServiceVersion(ctx.deployedSnapshot,ctx.project.project.id,target); const args=new URLSearchParams({env,service:target}).toString();const base="/p/"+encodeURIComponent(ctx.slug);
 if(isService&&(ctx.status.state==="crashed"||route.params.view==="restart"))return <FailedHealth ctx={ctx} progress={route.params.view==="restart"}/>;
 return <><PanelBody className="space-y-5 pt-4"><div><Row name={isService?"Service":"Resource"}>{ctx.kind.label}</Row><Row name="Hosting">{ctx.env?.target?.provider??ctx.env?.name??"No environment"}{ctx.env?.region?" · "+ctx.env.region:""}</Row>{ctx.target.type==="service"&&<Row name="Instances">{sev?sev.replicasReady+" ready · simulated":ctx.target.service.replicas+" configured"}</Row>}{version&&version.kind!=="revision"&&<Row name="Deployed source"><span className="break-all">{version.kind}: {version.label}</span></Row>}<Row name="Monthly estimate">{money(serviceMonthlyUsd(ctx.manifest,target,ctx.changeset))}</Row></div>
 {isService&&<><div className="rounded-card bg-inset p-3"><div className="mb-1 flex items-center gap-2 text-xs text-ink-mute"><ExampleDataChip stubId={usage.stubId}/></div><Link className="grid grid-cols-2 divide-x divide-line" href={base+"/metrics?"+args}>{[["CPU",usage.data?usage.data.cpuPct+"%":"…"],["Memory",usage.data?usage.data.memoryMiB+" MiB":"…"]].map(([k,v])=><div key={k} className="px-2"><span className="text-xs text-ink-mute">{k}</span><div className="text-lg font-semibold">{v}</div></div>)}</Link></div><NavRow onClick={()=>route.open("health-checks",{service:target})}><Activity size={16} className="text-signal-text"/>Service health</NavRow><details className="rounded-card border border-line px-3 py-2"><summary className="cursor-pointer text-sm font-medium">Health history</summary>{sev?.history?.length?<ul className="space-y-2 py-2 text-xs text-ink-mute">{sev.history.map((h,i)=><li key={i}><TimeAgo iso={h.at}/> · {h.status}{h.reason?" · "+h.reason:""}</li>)}</ul>:<p className="pt-2 text-xs text-ink-mute">No health events reported.</p>}</details><RestartHistory projectId={ctx.project.project.id} environmentId={ctx.env?.id} serviceId={target}/></>}
 <Group title="Connections" action={<Button size="sm" variant="ghost" icon={<Plus size={15}/>} disabled={!ctx.canEdit||!options.length} disabledReason={ctx.readOnlyReason??"No unconnected targets."} onClick={()=>setAdd(!add)}>Connect</Button>}>
 {add&&<div className="space-y-2 rounded-card bg-inset p-3"><Select aria-label="Connection target" value={other} onChange={e=>setOther(e.target.value)} options={[{value:"",label:"Choose a target"},...options.map(n=>({value:n.id,label:n.name}))]}/><Stage action="system.bind" input={{from:isService?target:other,to:isService?other:target}} label="Review connection" disabled={!ctx.canEdit||!options.some(n=>n.id===other)} onDone={()=>{setAdd(false);setOther("");}}/></div>}
 {outgoing.length?outgoing.map(b=><NavRow key={b.id} onClick={()=>route.open("connection",{binding:b.id,service:isService?target:undefined,resource:isService?undefined:target})}><ServiceMark size={17} kind={serviceKindOf(ctx.manifest,b.from).mark}/>{nodeDisplayName(ctx.manifest,b.from)}<ArrowRight size={14}/><ServiceMark size={17} kind={serviceKindOf(ctx.manifest,b.to).mark}/>{nodeDisplayName(ctx.manifest,b.to)}</NavRow>):<p className="text-sm text-ink-mute">No connections yet.</p>}</Group>
 {ctx.deployedRevision&&<div className="text-sm">{ctx.deployment?<Link href={base+"/deploys/"+encodeURIComponent(ctx.deployment.id)+"?env="+encodeURIComponent(env)}>Revision {ctx.deployedRevision.number} ›</Link>:<>Revision {ctx.deployedRevision.number}</>} · <TimeAgo iso={ctx.deployedRevision.createdAt}/></div>}</PanelBody>
 <PanelFooter equal>{[["logs","View logs",List],["metrics","View metrics",ChartNoAxesCombined]].map(([path,text,Icon])=>{const Glyph=Icon as typeof List;return <Link key={String(path)} className="inline-flex h-10 items-center justify-center gap-2 rounded-ctl border border-control-line text-sm hover:bg-inset" href={base+"/"+String(path)+"?"+args}><Glyph size={16}/>{String(text)}</Link>})}</PanelFooter></>;
}
