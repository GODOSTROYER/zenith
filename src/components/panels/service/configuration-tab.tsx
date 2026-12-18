"use client";
import Link from "next/link";
import { useState } from "react";
import { Braces, Pencil } from "lucide-react";
import { ServiceMark } from "@/components/marks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { PanelBody,PanelFooter } from "@/components/ui/panel";
import { configuredBuild } from "@/lib/view/observed-operations";
import { serviceRuntimeFacts } from "@/lib/view/runtime-policy";
import { serviceConfigDraft,serviceConfigInput,serviceConfigIssues,sourceResetWarning,resourceConfigDraft,resourceConfigInput,resourceConfigIssues,hasChanges,KIND_LABEL } from "@/lib/view/service-inspector-config";
import type { Service,Resource,ServiceSize } from "@/lib/domain/types";
import { Ask,Group,Row,Stage } from "./panel-parts";
import type { ServiceNodeContext } from "./use-service-node";
type Props={ctx:ServiceNodeContext;close:()=>void};
function ResourceConfig({ctx,resource,close}:Props&{resource:Resource}) {const [d,set]=useState(()=>resourceConfigDraft(resource));const input=resourceConfigInput(resource,d);const reason=resourceConfigIssues(resource,d)[0]?.reason||ctx.readOnlyReason;
 return <><PanelBody className="space-y-4 pt-5"><Group title="Resource configuration"><Field label="Name"><Input value={d.name} onChange={e=>set({...d,name:e.target.value})} disabled={!ctx.canEdit}/></Field><Field label="Size"><Select value={d.size} options={["nano","small","standard","performance"].map(v=>({value:v,label:v}))} onChange={e=>set({...d,size:e.target.value as ServiceSize})} disabled={!ctx.canEdit||resource.ownership!=="managed"}/></Field><Row name="Ownership">{resource.ownership}</Row></Group></PanelBody><PanelFooter start={<Ask/>} primary={hasChanges(input)?<Stage action="system.updateResource" input={input} disabled={!!reason} reason={reason} onDone={close}/>:<Button onClick={close}>Done</Button>}/></>;
}
function ServiceConfig({ctx,s,close}:Props&{s:Service}){
 const [d,set]=useState(()=>serviceConfigDraft(s)); const [editing,setEditing]=useState(false);const [advanced,setAdv]=useState(false);
 const build=configuredBuild(s.source), runtime=serviceRuntimeFacts(s,ctx.manifest);
 const input=serviceConfigInput(s,d);const reason=serviceConfigIssues(s,d)[0]?.reason||sourceResetWarning(s,input)||ctx.readOnlyReason; const field=(key:keyof typeof d,label:string)=><Field label={label}><Input mono value={d[key]} disabled={!ctx.canEdit} onChange={e=>set({...d,[key]:e.target.value})}/></Field>;
 return <><PanelBody className="space-y-5 pt-4"><Group title={<span className="flex items-center gap-2"><ServiceMark kind={s.source.type==="git"?"github":s.source.type==="image"?"docker":"unknown"} size={18}/>{s.source.type==="git"?"GitHub source":s.source.type==="image"?"Container image":"Blueprint source"}</span>} action={s.source.type!=="blueprint"&&<Button size="sm" icon={<Pencil size={13}/>} onClick={()=>setEditing(!editing)} disabled={!ctx.canEdit} disabledReason={ctx.readOnlyReason}>{editing?"Hide editor":s.source.type==="git"?"Change repository":"Change image"}</Button>}>
 {s.source.type==="git"?<>{editing?<>{field("repo","Repository")}{field("ref","Branch")}</>:<><Row name="Repository"><code>{d.repo}</code></Row><Row name="Branch"><code>{d.ref}</code></Row></>}<Row name="Automatic deploys">Off</Row><p className="text-xs text-ink-mute">Push-triggered deployment is not connected.</p></>:s.source.type==="image"?(editing?field("image","Image"):<Row name="Image"><code>{d.image}</code></Row>):<Row name="Source">Blueprint</Row>}</Group>
 {build&&<Group title={<span className="flex items-center gap-2"><Braces size={16}/> Build and run</span>}><Row name="Dockerfile"><code className="break-all">{build.dockerfile}{!build.explicitDockerfile && " (default)"}</code></Row><Row name="Build context"><code className="break-all">{build.context}</code></Row><p className="mt-2 text-xs leading-5 text-ink-mute">The Dockerfile takes precedence. Command overrides are unavailable, and source inspection only reports detected options; it does not run them.</p><Link className="mt-2 inline-block text-sm font-medium text-signal-text hover:underline" href="/platform/source">Open source inspection</Link></Group>}
 {s.kind==="web"&&<Group title="Network visibility"><Row name="Draft routing">{runtime.visibilityLabel}</Row><p className="text-sm text-ink-mute">{runtime.visibilityDetail}</p></Group>}
 <Group title="Advanced settings" action={<Button size="sm" variant="ghost" aria-expanded={advanced} onClick={()=>setAdv(!advanced)}>{advanced?"Hide":"Show"}</Button>}>{advanced&&<div className="space-y-3">{field("name","Service name")}<Field label="Kind"><Select value={d.kind} disabled={!ctx.canEdit} onChange={e=>set({...d,kind:e.target.value as Service["kind"]})} options={Object.entries(KIND_LABEL).map(([value,label])=>({value,label}))}/></Field>{(d.kind==="web"||d.kind==="worker")&&<>{field("port","Port")}{field("healthPath","Health path")}</>}{d.kind==="cron"&&field("schedule","Schedule")}</div>}</Group>
 {reason&&<p role="status" className="text-sm text-warn">{reason}</p>}</PanelBody><PanelFooter start={<Ask service={s.id}/>} primary={hasChanges(input)?<Stage action="system.updateService" input={input} disabled={!!reason} reason={reason} onDone={close}/>:<Button onClick={close}>Done</Button>}/></>;
}
export function ConfigurationTab({ctx,close}:Props){return ctx.target.type==="service"?<ServiceConfig key={JSON.stringify(ctx.target.service)} ctx={ctx} s={ctx.target.service} close={close}/>:<ResourceConfig key={JSON.stringify(ctx.target.resource)} ctx={ctx} resource={ctx.target.resource} close={close}/>;}
