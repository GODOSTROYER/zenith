"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, ExternalLink } from "lucide-react";
import type { PanelProps } from "@/components/panels/registry";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { useProjectData } from "@/components/shell/project-context";
import { useProjectHref } from "@/components/shell/use-project-href";
import { useShell } from "@/components/shell/shell-context";
import { roleAllows, roleReason, useRequiredRole } from "@/components/deploy/caller-role";
import { ServiceMark } from "@/components/marks/service-mark";
import { Button } from "@/components/ui/button";
import { PanelHeader, PanelBody, PanelSection, PanelFooter } from "@/components/ui/panel";
import { ActionConfirm, ErrorNote } from "@/components/screens/action-confirm";
import { compareState, envDisplayName, promoteCost, promoteCostSentence, resolveComparePair, sourcePreview, wholePromotionReview } from "@/lib/view/env-recovery-compare";
import { money } from "@/lib/view/cost";
import { EnvPicker } from "./env-picker";
import { useRevisionManifests } from "./use-revision-manifests";

export default function EnvironmentComparePanel({params,close}:PanelProps) {
  const {environments: visibleEnvs,project,changesets,deployments,selectedEnvId} = useProjectData();
  const {set,open} = usePanelRoute();
  const {boot} = useShell();
  const router=useRouter(), href=useProjectHref();
  const role = useRequiredRole("deploy.promote","editor");
  const roleBlocked = !roleAllows(boot, role);
  const environments = visibleEnvs.filter(env => env.projectId === project.id);
  const pick=resolveComparePair(environments,selectedEnvId,params);
  const from=environments.find(e=>e.id===pick.from), to=environments.find(e=>e.id===pick.to);
  const state=compareState(environments.length,from,to);
  const revisions=useRevisionManifests(project.id,from?.deployedRevisionId,to?.deployedRevisionId,state==="ready");
  const compare = useMemo(() => from && to && !revisions.error && !revisions.loading
    ? wholePromotionReview(project.id, from, to, revisions.source, revisions.target) : undefined,
  [project.id, from, to, revisions.source, revisions.target, revisions.loading, revisions.error]);
  const rows = compare?.rows ?? [];
  const [confirmKey, setConfirmKey] = useState<string>();
  const swap=(side:"from"|"to", id:string)=>{
    setConfirmKey(undefined);
    set(side==="from"?{from:id,to:pick.to===id?pick.from:pick.to}:{to:id,from:pick.from===id?pick.to:pick.from});
  };
  const reason=roleBlocked?roleReason(boot,role,"Promoting a revision"):state!=="ready"?"Choose two different environments with a deployed source revision.":revisions.loading?"Loading the deployed revisions.":!compare?"The exact revision comparison could not be loaded.":undefined;
  const scopedDeployments = deployments.filter(d => d.projectId === project.id);
  const preview=sourcePreview(scopedDeployments,from); const openable=preview && (/^https?:\/\//i.test(preview.url) || /^\/(?!\/)/.test(preview.url));
  const observedSource = scopedDeployments.some(d => from && d.environmentId === from.id && d.revisionId === from.deployedRevisionId && d.status === "succeeded");
  const targetName=to?envDisplayName(to.name):"target";
  const cost=promoteCost(to?changesets[to.id]:undefined,from?changesets[from.id]:undefined);
  return <><PanelHeader variant="task" title="Compare and promote" onBack={close} />
    <PanelBody><p className="mb-4 text-xs text-ink-mute">{project.name} / Environments</p>
      {state==="single-env" ? <PanelSection title="Add another environment" description="Compare deployed revisions across two environments before you promote."><Button onClick={()=>open("environment-create")}>Create environment</Button></PanelSection> : <>
      <div className="flex flex-wrap items-center gap-2"><EnvPicker label="Compare from" value={pick.from} other={pick.to} environments={environments} tone="source" onChange={id=>swap("from",id)}/><ArrowRight aria-hidden="true" size={16}/><EnvPicker label="Promote to" value={pick.to} other={pick.from} environments={environments} tone="target" onChange={id=>swap("to",id)}/></div>
      <PanelSection title="Changes to promote" description="Compare the full deployed revision. Selective promotion stays disabled pending a separate rehearsal.">
        {state==="source-empty"?<p>Nothing is deployed in {from?.name} yet.</p>:state==="same-revision"?<p>The two environments already run the same revision.</p>:revisions.error?<><ErrorNote error={revisions.error}/><Button onClick={revisions.retry}>Try again</Button></>:revisions.loading?<p role="status">Loading revision changes…</p>:!compare?<p>No exact revision comparison is available.</p>:rows.length ? <ul className="divide-y divide-line">{rows.map(r=><li key={r.key} className="flex items-center gap-3 py-3"><Check size={16} className="text-ok" aria-hidden="true"/><ServiceMark kind={r.mark}/><div className="min-w-0 flex-1"><p className="font-semibold">{r.name}</p><p className="text-sm text-ink-mute">{r.kindLabel} · {r.detail}</p></div><span className="text-xs text-ink-mute">{r.versionText}</span></li>)}</ul>:<p>No manifest differences. These are separate saved revisions.</p>}
        {compare && <p className="mt-3 text-sm text-ink-mute">{observedSource
          ? "A successful source deployment is recorded. It does not prove application health or test coverage."
          : "No successful source deployment is shown in the loaded history. Check that the exact source revision was tested before promoting it."}</p>}
        {!!compare?.warnings.length && <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-ink">{compare.warnings.map(w => <li key={w}>{w}</li>)}</ul>}
      </PanelSection>
      {to && changesets[to.id] && <PanelSection title={targetName+" estimate"} description={promoteCostSentence(cost,targetName)}><strong>{money(cost.targetNowUsd,{perMonth:true})} est.</strong>{cost.simulated && <span className="ml-2 text-xs text-ink-mute">Simulated</span>}</PanelSection>}
      {openable && preview && <a href={preview.url} target="_blank" rel="noreferrer" className="inline-flex gap-2 items-center text-sm font-semibold text-signal-text">Preview {from?.name}{preview.simulated ? " (simulated)":""}<ExternalLink size={15}/></a>}
      </>}</PanelBody>
    <PanelFooter secondary={<Button onClick={close}>Cancel</Button>} primary={<Button variant="primary" disabled={!!reason} disabledReason={reason} onClick={()=>setConfirmKey(compare?.key)}>Review promotion</Button>}/>
    {confirmKey && confirmKey === compare?.key && to && from?.deployedRevisionId && !reason && <ActionConfirm key={confirmKey} open onClose={()=>setConfirmKey(undefined)} actionId="deploy.promote" title={"Promote to "+targetName} description="Only the exact saved revision is promoted. Data is not copied and target approvals still apply."
      input={{environmentId:to.id,sourceEnvironmentId:from.id,revisionId:from.deployedRevisionId}} scope={{projectId:project.id,environmentId:to.id}} confirmLabel="Promote revision" typeToConfirm={to.class==="production"?to.name:undefined}
      onDone={r=>{const id=(r.data as {deploymentId?:string}|undefined)?.deploymentId; if(id)router.push(href("deploys/"+encodeURIComponent(id),{env:to.id})); else close();}}/>}
  </>;
}
