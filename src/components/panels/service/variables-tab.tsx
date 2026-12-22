"use client";
import { useRef, useState } from "react";
import { Braces, Download, Link as LinkIcon, Shield } from "lucide-react";
import { ConfigScope } from "./config-scope";
import { EnvPanel } from "@/components/inspector/env-panel";
import { PanelBody } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { bindingFacts } from "@/lib/view";
import { previewEnvKeys,type EnvFilePreview } from "@/lib/view/service-env-preview";
import { DoneFooter,Group,NavRow } from "./panel-parts";
import type { ServiceNodeContext } from "./use-service-node";

export function VariablesTab({ctx,close}:{ctx:ServiceNodeContext;close:()=>void}){
 const route=usePanelRoute();const [segment,setSegment]=useState<"variables"|"secrets">("variables");
 const [preview,setPreview]=useState<EnvFilePreview|null>(null);const [err,setErr]=useState("");const picker=useRef<HTMLInputElement>(null);
 if(ctx.target.type!=="service")return null;
 const links=ctx.manifest.bindings.filter(b=>b.from===ctx.nodeId).map(b=>bindingFacts(ctx.manifest,b.id)).filter((b): b is NonNullable<typeof b> => b!==null && b.envKeys.length>0);
 const read=async(file?:File)=>{if(!file)return;setErr("");setPreview(null);if(file.size>65536){setErr("Use a file smaller than 64 KiB.");return;}try{setPreview(previewEnvKeys(await file.text()))}catch{setErr("Could not read that file.")}};
 return <><PanelBody className="space-y-4 pt-4"><ConfigScope ctx={ctx} service={ctx.target.service}/><SegmentedControl block appearance="raised" label="Variable type" value={segment} onChange={setSegment} options={[{value:"variables",label:<span className="flex items-center gap-2"><Braces size={15}/>Variables</span>},{value:"secrets",label:<span className="flex items-center gap-2"><Shield size={15}/>Secrets</span>}]}/>
 {segment==="variables"&&<div className="flex justify-end"><input ref={picker} hidden type="file" aria-label="Preview a local .env file" onChange={e=>{const file=e.target.files?.[0];e.target.value="";void read(file)}}/><Button variant="ghost" size="sm" icon={<Download size={14}/>} onClick={()=>picker.current?.click()}>Preview .env</Button></div>}
 {segment==="variables"&&preview&&<Group title="File preview (not imported)"><p className="text-xs text-ink-mute">Only key names are shown. The file stays in this browser; nothing is saved or sent. Add individual entries below; use Secrets for credentials.</p><p className="break-words font-mono text-xs">{preview.keys.join(", ")||"No keys found"}</p>{(preview.unrecognised>0||preview.duplicates>0)&&<p className="text-xs">{preview.unrecognised} unrecognised lines · {preview.duplicates} duplicate keys</p>}<Button size="sm" onClick={()=>setPreview(null)}>Dismiss preview</Button></Group>}{err&&<p role="alert" className="text-sm text-err">{err}</p>}
 <fieldset disabled={!ctx.canEdit} className="min-w-0 space-y-3">{ctx.readOnlyReason&&<p className="text-xs text-ink-mute">{ctx.readOnlyReason}</p>}<EnvPanel key={segment} service={ctx.target.service} segment={segment}/></fieldset>
 {segment==="variables"&&links.length>0&&<Group title="From connections"><p className="text-xs text-ink-mute">Config names only. Availability depends on the provider; open a connection to review its URL alias.</p>{links.map(b=><NavRow key={b.id} onClick={()=>route.open("connection",{service:ctx.nodeId,binding:b.id})}><LinkIcon size={14}/><span><strong className="text-sm">{b.to.name}</strong><span className="block break-words font-mono text-xs text-ink-mute">{b.envKeys.join(", ")}</span></span></NavRow>)}</Group>}
 <p className="text-xs text-ink-mute">Use a secret for passwords and API keys.</p></PanelBody><DoneFooter service={ctx.nodeId} close={close}/></>;
}
