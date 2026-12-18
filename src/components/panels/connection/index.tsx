"use client";
import { ArrowRight,Activity } from "lucide-react";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { useProjectData } from "@/components/shell/project-context";
import { useShellOptional } from "@/components/shell/shell-context";
import { ServiceMark } from "@/components/marks";
import { Button } from "@/components/ui/button";
import { PanelBody,PanelHeader,PanelFooter } from "@/components/ui/panel";
import { PlanFirst } from "@/components/inspector/plan-first";
import { BindingEditor } from "@/components/inspector/binding-editor";
import { RuntimeRehearsal } from "../service/runtime-rehearsal";
import { sandboxRehearsalBlock } from "@/lib/view/runtime-policy";
import { bindingFacts,serviceKindOf } from "@/lib/view";
import type { PanelProps } from "@/components/panels/registry";
import { Group,Row } from "../service/panel-parts";
import { BindingAliasEditor } from "./binding-alias-editor";
export default function Connection({params,close}:PanelProps){
 const p=useProjectData(),route=usePanelRoute(),boot=useShellOptional()?.boot;const role=boot?.role;const m=p.project.workingManifest;
 const id=params.binding??"";const f=bindingFacts(m,id);const b=m.bindings.find(c=>c.id===id);
 const connection=boot?.connections.find(c=>c.id===p.selectedEnv?.connectionId);
 const placement=m.version===2&&f?[f.from,f.to].map(end=>(m.nodePlacement?.[end.id]??m.nodePlacement?.[end.name])?.provider):[];
 const blocked=sandboxRehearsalBlock(p.project.id,p.selectedEnv,connection,placement);
 const rehearsing=params.view==="test";
 const back=()=>{if(params.service||params.resource)route.open("service",{service:params.service,resource:params.resource});else close()};
 return <><PanelHeader variant="task" title="Connections" onBack={back}/>{!f||!b?<PanelBody className="pt-5"><p className="text-sm">This connection isn’t in the working draft. Select an edge or a service on the canvas.</p></PanelBody>:<><PanelBody className="space-y-6 pt-5"><div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-card border border-line bg-inset p-5">{[f.from,f.to].map((n,i)=><div key={n.id} className={i?"col-start-3 row-start-1 flex flex-col items-center gap-2":"flex flex-col items-center gap-2"}><ServiceMark kind={serviceKindOf(m,n.id).mark} size={30}/><span className="max-w-full truncate text-sm font-medium">{n.name}</span></div>)}<ArrowRight size={20} className="col-start-2 row-start-1 text-ok"/></div>
 <Group title="Connected in the draft"><p className="text-sm text-ink-mute">{f.note??f.from.name+" → "+f.to.name+" · "+f.capabilityLabel}</p><Row name="Network intent">{f.network}</Row><Row name="Protocol">{f.protocol.label}{f.protocol.port?" · "+f.protocol.port:""}</Row><Row name="Reference"><code>{f.envKeys.join(", ")||"No injected variables"}</code></Row></Group><BindingAliasEditor key={id+":"+(b.envAlias??"")} binding={b} canEdit={role!=="viewer"}/>{rehearsing?<RuntimeRehearsal key={JSON.stringify([p.project.id,p.selectedEnvId,id])} kind="binding" blocked={blocked}/>:<div className="rounded-card bg-inset p-4 text-sm"><strong>Runtime reachability</strong><p className="mt-1 text-ink-mute">Not measured. A binding in the draft is not proof that a running service can connect.</p></div>}
 <details><summary className="cursor-pointer text-sm font-medium">Edit connection details</summary><fieldset className="mt-3" disabled={role==="viewer"}><BindingEditor binding={b}/></fieldset></details></PanelBody>
 <PanelFooter start={<PlanFirst actionId="system.unbind" input={{bindingId:id}} label="Disconnect" variant="ghost" disabled={role==="viewer"} disabledReason="Developer access required." confirmName={f.to.name} onDone={back}/>} primary={<Button icon={<Activity size={15}/>} onClick={()=>route.set({view:rehearsing?undefined:"test"})}>{rehearsing?"Close rehearsal":"Open connection rehearsal"}</Button>}/></>}</>;
}
