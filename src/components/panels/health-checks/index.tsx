"use client";
import { useState } from "react";
import { Activity } from "lucide-react";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { useProjectData } from "@/components/shell/project-context";
import { useShellOptional } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { PanelBody,PanelHeader,PanelFooter } from "@/components/ui/panel";
import { healthStatusCard, healthTarget, healthTargetNotice, checkHealthPathDraft, healthPathChanged, healthPathUpdateInput, formatSeconds, formatThreshold, pendingHealthPath } from "@/lib/view/service-flows-health";
import { healthProbeSettings } from "@/lib/view/health-probe-settings";
import type { PanelProps } from "@/components/panels/registry";
import type { Service } from "@/lib/domain/types";
import { useServiceNode,type ServiceNodeContext } from "../service/use-service-node";
import { Group,Row,Stage } from "../service/panel-parts";
import { StatusCard } from "./status-card";
import { sandboxRehearsalBlock } from "@/lib/view/runtime-policy";
import { RuntimeRehearsal } from "../service/runtime-rehearsal";

function Form({s,ctx,params,close}:PanelProps&{s:Service;ctx:ServiceNodeContext}) {
  const route=usePanelRoute();
  const run=params.view==="test"||params.view==="run";
  const [path,setPath]=useState(s.healthPath??"");
  const connection=useShellOptional()?.boot?.connections.find(conn=>conn.id===ctx.env?.connectionId);
  const manifest=ctx.project.project.workingManifest;
  const placement=manifest.version===2 ? manifest.nodePlacement?.[s.id] ?? manifest.nodePlacement?.[s.name] : undefined;
  const provider=placement?.provider ?? connection?.provider ?? ctx.env?.target?.provider;
  const routeIds=new Set(ctx.manifest.routes.map(r=>r.id));
  const routed=ctx.manifest.bindings.some(b=>b.to===s.id&&b.capability==="http"&&routeIds.has(b.from));
  const settings=healthProbeSettings({service:s,provider,routed,awsMode:connection?.provider==="aws"?(connection.platformConnectionId?"bridge":"export"):undefined});
  const pending=pendingHealthPath(ctx.changeset?.items,s.id);
  const health=ctx.health?.services[s.id];
  const card=healthStatusCard({status:ctx.status,health,environmentName:ctx.env?.name??"this environment",serviceName:s.name});
  const valid=checkHealthPathDraft(path), changed=healthPathChanged(s.healthPath,path);
  const input=healthPathUpdateInput(s.id,path);
  const blocked=sandboxRehearsalBlock(ctx.project.project.id,ctx.env,connection,[placement?.provider]);
  const back=()=>route.set({view:undefined});
  return <>
    <PanelHeader variant="icon" title={run?"Health-check rehearsal":"Health checks"} mark={<Activity size={21}/>} subtitle={ctx.address?.text??s.name}/>
    <PanelBody className="space-y-5">
      {run ? <RuntimeRehearsal kind="health" key={ctx.env?.id??"no-env"} blocked={blocked}/> : <>
        <StatusCard card={card} path={pending ? pending.before ?? null : s.healthPath??null}/>
        <Group title="Request">
          <Field label="Custom path" help="Leave blank to use provider defaults, not to disable health checks. A draft edit takes effect on a subsequent deployment."
            error={!valid.ok ? valid.error : undefined}>
            <Input mono value={path} placeholder="/" disabled={!ctx.canEdit} onChange={e=>setPath(e.target.value)}/>
          </Field>
          {pending&&<p className="text-xs text-ink-mute">Deployed path: {pending.before??"not set"} · draft: {pending.after??"not set"}</p>}
        </Group>
        <Group title={settings.label}>
          <p className="text-sm text-ink-mute">{settings.description}</p>
          {settings.checks.map(check=><div className="rounded-card border border-line p-3" key={check.label}>
            <h4 className="text-sm font-semibold">{check.label} · {check.transport}</h4>
            <Row name="Target">{check.path??"Port only"}{check.port?" · port "+check.port:""}</Row>
            {check.accepts&&<Row name="Accepted HTTP status">{check.accepts}</Row>}
            <Row name="Interval">{formatSeconds(check.intervalSec)}</Row>
            {check.timeoutSec!==undefined&&<Row name="Timeout">{formatSeconds(check.timeoutSec)}</Row>}
            {check.initialDelaySec!==undefined&&<Row name={check.label==="Load balancer"?"Service startup grace":"Initial delay"}>{formatSeconds(check.initialDelaySec)}</Row>}
            <Row name="Failure threshold">{formatThreshold(check.failureThreshold)}</Row>
          </div>)}
        </Group>
      </>}
    </PanelBody>
    <PanelFooter secondary={<Button onClick={run?back:()=>route.set({view:"test"})}>{run?"Back":"Open rehearsal"}</Button>}
      primary={changed&&!run&&input?<Stage action="system.updateService" input={input} label="Review draft path" disabled={!ctx.canEdit} reason={ctx.readOnlyReason} onDone={close}/>:<Button onClick={close}>Done</Button>}/>
  </>;
}

export default function HealthChecks(props:PanelProps) {
  const p=useProjectData(),n=useServiceNode(props.params);
  const tgt=healthTarget(p.project.workingManifest,props.params.service??props.params.resource);
  if (tgt.kind!=="service"||n.at!=="ready") {
    const copy=tgt.kind==="service"?{title:"Service unavailable",body:"Return to the canvas and select a service."}:healthTargetNotice(tgt);
    return <><PanelHeader variant="task" title="Health checks"/><PanelBody className="pt-5"><strong>{copy.title}</strong><p className="mt-1 text-sm text-ink-mute">{copy.body}</p></PanelBody></>;
  }
  return <Form key={tgt.service.id+":"+p.selectedEnvId} {...props} s={tgt.service} ctx={n.ctx}/>;
}
