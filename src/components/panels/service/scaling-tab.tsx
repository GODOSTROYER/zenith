"use client";
import { useState } from "react";
import { Check,Minus,Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PanelBody,PanelFooter } from "@/components/ui/panel";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { useStubAction,useStubRead } from "@/components/screens/use-stub";
import { metrics } from "@/lib/stubs/metrics";
import { services } from "@/lib/stubs/services";
import { SIZE_SPECS } from "@/lib/cost/pricing";
import { asV1,money,serviceMonthlyUsd } from "@/lib/view";
import type { Service,ServiceSize } from "@/lib/domain/types";
import { Ask,Group,Row,Stage } from "./panel-parts";
import type { ServiceNodeContext } from "./use-service-node";
function Form({ctx,s,close}:{ctx:ServiceNodeContext;s:Service;close:()=>void}){
 const [size,setSize]=useState(s.size);const [replicas,setRep]=useState(s.replicas);const auto=useStubAction(services.setAutoscaling);
 const usage=useStubRead(metrics.current,ctx.env?.id??"",s.id,{name:s.name}); const changed=size!==s.size||replicas!==s.replicas;
 const replicaEligible=s.kind==="web"||s.kind==="worker";const canEdit=ctx.canEdit&&s.ownership==="managed";const m=asV1(ctx.manifest);const current=serviceMonthlyUsd(m,s.id,ctx.changeset);
 const previewC=serviceMonthlyUsd({...m,services:m.services.map(n=>n.id===s.id?{...n,size,replicas}:n)},s.id);
 return <><PanelBody className="space-y-5 pt-4"><div className="rounded-card bg-inset p-3 text-sm"><div className="flex items-center justify-between gap-2"><span>CPU <strong>{usage.data?.cpuPct??"–"}%</strong></span><span>Memory <strong>{usage.data?.memoryMiB??"–"} MiB</strong></span></div><ExampleDataChip stubId={usage.stubId}/></div>
 <Group title="Size per instance"><div role="group" aria-label="Size per instance" className="grid grid-cols-2 gap-2">{Object.entries(SIZE_SPECS).map(([k,v])=><button key={k} type="button" aria-pressed={size===k} disabled={!canEdit} onClick={()=>setSize(k as ServiceSize)} className={"flex items-center justify-between rounded-card border p-3 text-left text-sm hover:bg-inset "+(size===k?"border-signal bg-inset":"border-line")}><span>{v.vcpu} vCPU<p className="text-xs text-ink-mute">{v.memoryMb} MiB · {k}</p></span>{size===k&&<Check size={15} className="text-signal-text"/>}</button>)}</div></Group>
 <Group title="Capacity"><Row name="Autoscaling"><Button size="sm" variant="ghost" onClick={()=>void auto.run(ctx.project.project.id,s.id,{enabled:true,minReplicas:1,maxReplicas:4,targetCpuPct:70})}>Preview</Button></Row><Row name="Instances"><div className="flex items-center gap-3"><Button size="sm" aria-label="Decrease instances" disabled={!canEdit||!replicaEligible||replicas<=0} onClick={()=>setRep(x=>x-1)}><Minus size={14}/></Button>{replicas}<Button size="sm" aria-label="Increase instances" disabled={!canEdit||!replicaEligible||replicas>=10} onClick={()=>setRep(x=>x+1)}><Plus size={14}/></Button></div></Row></Group>
 <Group title="Monthly estimate"><Row name="This service">{money(changed?previewC:current,{perMonth:true})}</Row><Row name="Project total">{ctx.changeset?money(ctx.changeset.projectedMonthlyUsd+(changed?previewC-current:0),{perMonth:true}):"Not priced"}</Row><p className="text-xs text-ink-mute">Estimates only. Review the provider’s plan before deploying.</p></Group></PanelBody><PanelFooter start={<Ask service={s.id}/>} primary={changed?<Stage action="system.updateService" input={{serviceId:s.id,size,...(replicaEligible?{replicas}:{})}} disabled={!canEdit} reason={ctx.readOnlyReason??"Externally managed resources are read-only."} onDone={close}/>:<Button onClick={close}>Done</Button>}/></>;
}
export function ScalingTab({ctx,close}:{ctx:ServiceNodeContext;close:()=>void}){return ctx.target.type==="service"?<Form key={JSON.stringify(ctx.target.service)} s={ctx.target.service} ctx={ctx} close={close}/>:null;}
