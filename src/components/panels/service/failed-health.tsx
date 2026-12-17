"use client";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { PanelBody,PanelFooter } from "@/components/ui/panel";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { PlanFirst } from "@/components/inspector/plan-first";
import { useStubRead } from "@/components/screens/use-stub";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { services } from "@/lib/stubs/services";
import { metrics } from "@/lib/stubs/metrics";
import { RestartHistory } from "./restart-history";
import { Group,Row } from "./panel-parts";
import type { ServiceNodeContext } from "./use-service-node";
export function FailedHealth({ctx,progress}:{ctx:ServiceNodeContext;progress:boolean}){
 const route=usePanelRoute(),env=ctx.env?.id??"",id=ctx.nodeId;
 const usage=useStubRead(metrics.current,env,id,{name:ctx.nodeName});
 const run=useStubRead(services.restartStatus,env,"example",{serviceId:id});
 const hs=ctx.health?.services[id];
 const logs="/p/"+encodeURIComponent(ctx.slug)+"/logs?"+new URLSearchParams({env,service:id});
 return <><PanelBody className="space-y-5 pt-5"><Group title={progress?"Restart rehearsal":ctx.nodeName+" stopped"}>
 <p className="text-sm text-ink-mute">{progress?"The platform records a simulated restart; no running process is restarted. The steps below illustrate a provider's restart sequence.":ctx.status.reason??"There are no healthy replicas. Health values on this screen are simulated."}</p></Group>
 {progress?<Group title="Simulated steps" action={<ExampleDataChip stubId={run.stubId}/>}><ol className="space-y-3">{run.data?.steps.map((s,i)=><li key={s.key} className="rounded-ctl border border-line p-3 text-sm"><b>{i+1}. {s.label}</b><p className="text-xs text-ink-mute">{s.detail} · example {s.status}</p></li>)}</ol></Group>:<><div className="rounded-card bg-inset p-4"><div className="flex justify-between gap-2 text-sm"><strong>Memory</strong><span>{usage.data?usage.data.memoryMiB+" / "+usage.data.memoryLimitMiB+" MiB":"–"}</span></div><ExampleDataChip stubId={usage.stubId}/></div>
 <Group title="Service health"><Row name="Revision">{ctx.deployedRevision?"Revision "+ctx.deployedRevision.number:"Unavailable"}</Row><Row name="Health checks">{hs?hs.replicasReady+" of "+hs.replicasDesired+" ready (simulated)":"Unknown"}</Row><Row name="Last exit">Not reported</Row>
 <details><summary className="cursor-pointer text-sm text-signal-text">Health history</summary>{hs?.history?.length?<ul className="space-y-1 py-2 text-xs">{hs.history.map((h,i)=><li key={i}>{new Date(h.at).toLocaleTimeString()} · {h.status} {h.reason}</li>)}</ul>:<p className="mt-2 text-xs text-ink-mute">No health events reported.</p>}</details><RestartHistory projectId={ctx.project.project.id} environmentId={ctx.env?.id} serviceId={id}/></Group>
 <div className="flex flex-wrap gap-2"><Button variant="link" size="sm" onClick={()=>route.set({tab:"scaling",view:undefined})}>Review scaling ›</Button><Button variant="link" size="sm" onClick={()=>route.open("gimbal",{context:"health",service:id})}>Why did it stop?</Button></div></>}</PanelBody>
 <PanelFooter start={<Link href={logs} className="rounded-ctl border border-line px-4 py-2 text-sm hover:bg-inset">View logs</Link>} primary={progress?<Button onClick={()=>route.set({view:undefined})}>Back to summary</Button>:<PlanFirst actionId="ops.restartService" input={{serviceId:id}} scope={{projectId:ctx.project.project.id,environmentId:env}} label="Simulate restart" disabled={!ctx.canEdit||!env} disabledReason={ctx.readOnlyReason??"Select an environment first."} onDone={()=>route.set({view:"restart"})}/>}/></>;
}
