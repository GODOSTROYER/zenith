"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { NavigatorScreen, type PlannerModeProp } from "@/components/navigator/navigator-screen";
import { useProjectData } from "@/components/shell/project-context";
import { PanelHeader, PanelBody, PanelFooter } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { readPlannerDisplay } from "@/components/gimbal/planner-display";
import { useGuide } from "@/components/guide/guide-context";
import type { PanelProps } from "@/components/panels/registry";

export default function GimbalPanel({params,close}:PanelProps){
 const { project, selectedEnv }=useProjectData(), guide=useGuide(),router=useRouter();
 const [config,setConfig]=useState<{mode:PlannerModeProp;model?:string}|null>(null),[failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0);
 useEffect(()=>{let active=true;setFailed(false);readPlannerDisplay().then(v=>{if(active)setConfig(v);}).catch(()=>{if(active)setFailed(true);});return()=>{active=false;};},[attempt]);
 const ctx=params.context || "";
 const contextId=(kind:string)=>ctx.startsWith(kind+":")?ctx.slice(kind.length+1):undefined;
 const scope={workspaceId:project.workspaceId,projectId:project.id,environmentId:selectedEnv?.id,
   serviceId:params.service||contextId("service"),deploymentId:params.deployment||contextId("deployment"),alertId:params.alert||contextId("alert")};
 const ask=(params.ask || (scope.serviceId?(ctx==="health"?"Why did it stop?":"Show this service"):"")).slice(0,500);
 return <><PanelHeader variant="icon" title="Gimbal" mark={<GimbalMark size={28}/>} subtitle="Ask about recorded state or plan a change" />
 <PanelBody className="space-y-3">
 <p className="rounded-ctl border border-line p-2 text-xs text-ink-mute">{project.name}{selectedEnv ? " · "+selectedEnv.name : " · project scope"}.
  Environment actions use this target; draft changes apply to the project. Nothing executes when you ask.</p>
 {config?<NavigatorScreen key={ask+"|"+JSON.stringify(scope)} slug={project.slug} compact initialGoal={ask} askScope={scope} plannerMode={config.mode} plannerModel={config.model}/>:failed?
   <div role="alert" className="space-y-3 text-sm"><p>The planner settings could not be loaded. No request was sent.</p><Button variant="quiet" onClick={()=>setAttempt(n=>n+1)}>Try again</Button> <Button variant="link" onClick={()=>router.push("/p/"+encodeURIComponent(project.slug)+"/navigator")}>Open full planner</Button></div>:
   <p role="status" className="text-sm text-ink-mute">Loading the planner…</p>}
 </PanelBody><PanelFooter secondary={<Button variant="quiet" onClick={close}>Close</Button>} primary={guide && <Button variant="link" onClick={()=>{close();guide.startExplain();}}>Explain this screen</Button>}/></>;
}
