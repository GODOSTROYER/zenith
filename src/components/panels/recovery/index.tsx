"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Cpu, History, Play, RotateCcw } from "lucide-react";
import type { PanelProps } from "@/components/panels/registry";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { useProjectData } from "@/components/shell/project-context";
import { useProjectHref } from "@/components/shell/use-project-href";
import { useShell } from "@/components/shell/shell-context";
import { roleAllows, roleReason, useRequiredRole } from "@/components/deploy/caller-role";
import { useScopedActionPlan } from "@/components/deploy/use-scoped-action-plan";
import { useJson } from "@/lib/client/api";
import type { Deployment, Revision } from "@/lib/domain/types";
import { money } from "@/lib/view/cost";
import { ActionConfirm } from "@/components/screens/action-confirm";
import { Button } from "@/components/ui/button";
import { PanelBody, PanelFooter, PanelHeader, PanelSection } from "@/components/ui/panel";
import { buildRecoveryOptions, defaultRecoveryKind, findRecoveryNode, recoveryBackTarget, recordedRecoveryPredecessor, type RecoveryKind } from "@/lib/view/env-recovery-options";
import { matchingRevision } from "@/lib/view/deploys-inspect";
import { RecoveryTargetPicker } from "./target-picker";

export default function RecoveryPanel({ params, close }: PanelProps) {
  const { project, selectedEnv: candidate, selectedEnvId, revisions, manifestHash } = useProjectData();
  const selectedEnv = candidate?.projectId === project.id && candidate?.id === selectedEnvId ? candidate : undefined;
  const { open, set } = usePanelRoute();
  const href = useProjectHref(), router = useRouter();
  const { boot } = useShell();
  const target = findRecoveryNode(project.workingManifest, params.service);
  const liveId = selectedEnv?.deployedRevisionId;

  const history = useJson<{ deployments: Deployment[] }>(
    selectedEnv && liveId ? `/api/environments/${encodeURIComponent(selectedEnv.id)}/deployments?status=succeeded&limit=200` : null
  );
  const liveRead = useJson<{ revision: Revision }>(liveId ? `/api/revisions/${encodeURIComponent(liveId)}` : null);
  const live = matchingRevision(liveRead.error ? undefined : liveRead.data?.revision, project.id, liveId);
  const previous = selectedEnv && !history.error ? recordedRecoveryPredecessor(history.data?.deployments ?? [], selectedEnv, revisions) : undefined;
  const options = target && selectedEnv ? buildRecoveryOptions({
    target, environment: selectedEnv, revisions,
    // Explicit null opts out of the old revision-number fallback.
    recordedPreviousId: previous?.id ?? null,
    runningServiceIds: live?.manifest.services.map(s => s.id) ?? [],
  }) : [];
  const [chosen, setChosen] = useState<RecoveryKind | null>(null);
  const chosenOption = options.find(o => o.kind === chosen && !o.unavailable);
  const active = chosenOption ?? options.find(o => o.kind === defaultRecoveryKind(options));
  const role = useRequiredRole(active?.actionId ?? "ops.scaleService", "editor");
  const scope = { projectId: project.id, environmentId: selectedEnv?.id };
  const review = useScopedActionPlan(active && selectedEnv ? {
    actionId: active.actionId, call: { input: active.input, scope },
    revisionToken: [manifestHash, liveId].join(":"),
  } : undefined);
  const unavailable = !active
    ? "No supported recovery option for this selection."
    : !roleAllows(boot, role) ? roleReason(boot, role, "Reviewing recovery")
      : review.plan?.blocked ?? (!review.plan ?
        (review.failed ? "The recovery plan could not be loaded." : "Checking the recovery plan…") : undefined);
  const confirmScope = active && selectedEnv ? JSON.stringify([
    project.id, selectedEnv.id, selectedEnv.class, selectedEnv.activeDeploymentId, liveId, manifestHash, active.actionId, active.input,
  ]) : undefined;
  const [confirmKey, setConfirmKey] = useState<string>();
  const backTo = recoveryBackTarget(params);
  const back = () => backTo ? open(backTo.panel, backTo.params) : close();

  return <>
    <PanelHeader variant="task" title="Review recovery" onBack={back} />
    <PanelBody>{!selectedEnv ? (
      <PanelSection title="No environment selected" description="Select an environment on the canvas before reviewing recovery."><Button onClick={close}>Back to canvas</Button></PanelSection>
    ) : !target ? (
      <RecoveryTargetPicker manifest={project.workingManifest} environmentName={selectedEnv.name} alert={params.alert}
        missingTarget={Boolean(params.service)} example={params.source === "example"}
        onChoose={id => { setChosen(null); setConfirmKey(undefined); set({ service: id }); }} />
    ) : <>
      {params.source === "example" && <p role="note" className="mb-3 rounded-ctl border border-line p-3 text-sm">This example does not indicate a real problem. Confirmed actions below use the actual workspace.</p>}
      <p className="mb-3 text-sm text-ink-mute">{target.node.name} / {project.name} / {selectedEnv.name}</p>
      <PanelSection title="Choose a fix" description="Options use the saved draft and this environment’s own recorded history. There is no one-step recovery that combines these actions." action={target.type === "service" ? <Button size="sm" icon={<Play />} onClick={() => open("simulate", { service: target.node.id })}>Simulate</Button> : undefined}>
        <fieldset className="grid gap-2">
          <legend className="sr-only">Choose a recovery action</legend>
          {options.map(o => {
            const Icon = o.kind === "scale" ? Cpu : o.kind === "restart" ? RotateCcw : ArrowLeft;
            return <label key={o.kind} className={`flex items-center gap-3 rounded-card border p-3 ${active?.kind === o.kind ? "border-signal bg-signal-dim" : "border-line bg-bg2"} ${o.unavailable ? "opacity-65" : "cursor-pointer"}`}>
              <Icon aria-hidden="true" size={17} /><span className="min-w-0 flex-1">
                <strong className="text-sm">{o.title}</strong><span className="block text-xs text-ink-mute">{o.unavailable ?? o.detail}</span>
              </span><input type="radio" name="recovery-option" checked={active?.kind === o.kind} disabled={!!o.unavailable} onChange={() => { setConfirmKey(undefined); setChosen(o.kind); }} />
            </label>;
          })}
        </fieldset>
      </PanelSection>
      {active && <PanelSection title="Expected impact" description={active.kind === "scale" ? "This stages an edit to the project draft. It takes a separate deploy to change live capacity."
        : active.kind === "restart" ? "Simulated restart: no process is restarted." : "Restore changes the system definition, not the data written since."}>
        <dl className="divide-y divide-line border-y border-line text-sm">
          {active.replicas && <div className="flex justify-between gap-4 py-3"><dt>Draft capacity</dt><dd>{active.replicas.from} → {active.replicas.to} instances</dd></div>}
          {active.revision && <div className="flex justify-between gap-4 py-3"><dt>Recorded rollback target</dt><dd>Revision {active.revision.number}</dd></div>}
          {review.plan && !review.plan.blocked && Number.isFinite(review.plan.costDeltaUsd) && <div className="flex justify-between gap-4 py-3"><dt>Plan estimate change</dt><dd>{money(review.plan.costDeltaUsd, { sign: true, perMonth: true })} est.</dd></div>}
          {review.plan?.requiresApproval && <div className="py-3">Deployment approval required</div>}
        </dl>
        <p role="status" className="mt-3 text-xs text-ink-mute">{unavailable || review.plan?.summary}</p>
        {!unavailable && !!review.plan?.details.length && <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-semibold">Review affected changes</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-mute">{review.plan.details.map((detail, i) => <li key={i}>{detail}</li>)}</ul>
        </details>}
      </PanelSection>}
    </>}</PanelBody>
    <PanelFooter secondary={<Button onClick={back}>Cancel</Button>} primary={<Button variant="primary" icon={active?.kind === "restore_revision" ? <History /> : undefined} disabled={!!unavailable} disabledReason={unavailable} onClick={() => setConfirmKey(confirmScope)}>{active?.editsDraft ? "Review draft scale" : active?.cta ?? "Review action"}</Button>} />
    {confirmKey && confirmKey === confirmScope && active && selectedEnv && !unavailable && <ActionConfirm key={confirmKey} open onClose={() => setConfirmKey(undefined)} actionId={active.actionId} input={active.input} scope={scope} title={active.title}
      confirmLabel={active.editsDraft ? "Stage scale change" : active.kind === "restart" ? "Simulate restart" : "Restore revision"}
      danger={active.kind === "restore_revision"} typeToConfirm={active.kind === "restore_revision" && selectedEnv.class === "production" ? selectedEnv.name : undefined}
      onDone={r => {
        const id = (r.data as { deploymentId?: string } | undefined)?.deploymentId;
        if (id) router.push(href("deploys/" + encodeURIComponent(id), { env: selectedEnv.id }));
        else if (active.editsDraft) open("review");
        else back();
      }} />}
  </>;
}
