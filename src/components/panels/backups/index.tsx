"use client";

import { useReducer, useState, type ReactNode } from "react";
import { Archive, ChevronRight, Database, History } from "lucide-react";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import type { PanelProps } from "@/components/panels/registry";
import { useProjectData } from "@/components/shell/project-context";
import { useShell } from "@/components/shell/shell-context";
import { roleAllows, roleReason, useRequiredRole } from "@/components/deploy/caller-role";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { Button } from "@/components/ui/button";
import { PanelBody, PanelHeader, PanelSection, PanelFooter } from "@/components/ui/panel";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { resolvePolicies } from "@/lib/resources/manifest-v2";
import { draftCopyName } from "@/lib/view/verified-backups";
import { backupView, priorBackupView, backupUtc, restorePreviewDestination, type BackupView } from "@/lib/view/backup-surface";
import { REHEARSAL_COPY_CHECKS, rehearseBackup, rehearsalPoint, rehearsalPoints, startBackupRehearsal } from "@/lib/view/backup-rehearsal";
import { VerifiedBackupsPanel } from "./verified";

const TITLES: Record<BackupView, string> = {
  list: "Backups", schedule: "Backup schedule", progress: "Backup rehearsal", restore: "Restore to a copy",
  copy: "Copy rehearsal", stopped: "Restore stopped", verify: "Verify a copy", switch: "Review connection change",
  approval: "Approval is unavailable", verified: "Connection status",
};
const CARD = "rounded-card border border-line bg-bg2 p-4";
const NOTE = "Preview only. Uses fictional records. No data, schedule, or connection will change.";
const PHASE_LABEL = {
  snapshot: "Snapshot", upload: "Upload", verify: "Artifact readback", ready: "Completed example", cancelled: "Cancelled example",
} as const;
const gib = (bytes: number) => (bytes / (1024 ** 3)).toFixed(1) + " GiB";

function Rows({ rows }: { rows: readonly (readonly [string, ReactNode])[] }) {
  return <KeyValueList divided>{rows.map(([label, value]) => <KeyValueRow key={label} label={label} value={value} />)}</KeyValueList>;
}

/** A demonstration only. Nothing leaves local React state. */
function BackupPanelView({ params, close }: PanelProps) {
  const { project, selectedEnv, selectedEnvId } = useProjectData();
  const { set, open } = usePanelRoute();
  const { boot } = useShell();
  const manifest = project.workingManifest;
  const resource = manifest.resources.find(r => r.id === params.resource && r.kind === "postgres");
  const db = resource?.name ?? "database";
  const service = manifest.services.find(s => manifest.bindings.some(b => b.from === s.id && b.to === resource?.id && b.capability === "sql"));
  const [flow, dispatch] = useReducer(rehearseBackup, {
    workspaceId: project.workspaceId, projectId: project.id, environmentId: selectedEnvId, resourceId: resource?.id ?? "", sourceName: db,
  }, startBackupRehearsal);
  const [when, setWhen] = useState<"02:00" | "14:00">("02:00");
  const editor = useRequiredRole("deploy.apply", "editor");
  const readOnly = !roleAllows(boot, editor);
  const roleGate = readOnly ? roleReason(boot, editor, "Rehearsing a database change") : undefined;
  const view = backupView(params.view);
  const points = rehearsalPoints(flow);
  const point = rehearsalPoint(flow, params.backup);
  const copy = point && flow.copy?.pointId === point.id ? flow.copy : undefined;
  const copyName = resource && draftCopyName(resource.name, manifest);
  const run = flow.run;
  const busy = run && run.phase !== "cancelled" && run.phase !== "ready";

  const next = (v: BackupView, id?: string) =>
    set({ view: v === "list" ? undefined : v, backup: v === "list" || v === "schedule" ? undefined : id ?? point?.id });
  const back = () => view === "list" ? close() : next(priorBackupView(view));
  const primary = (label: string, action: () => void, why?: string) =>
    <Button variant="primary" disabled={!!why || readOnly} disabledReason={why ?? roleGate} onClick={action}>{label}</Button>;
  const secondary = (label: string, action: () => void) => <Button onClick={action}>{label}</Button>;
  const header = <PanelHeader variant="task" title={TITLES[view]} onBack={back} breadcrumb={[project.name, selectedEnv?.name ?? "Environment", db]} />;

  let body: ReactNode;
  let left = secondary("Back", back);
  let right: ReactNode;
  if (!resource || !selectedEnv) {
    body = <PanelSection title="Choose a database" description="A single Postgres database is in scope for this fictional rehearsal.">
      {manifest.resources.filter(r => r.kind === "postgres").map(r =>
        <Button key={r.id} icon={<Database aria-hidden="true" />} onClick={() => open("backups", { resource: r.id })}>{r.name}</Button>)}
    </PanelSection>;
  } else if (!point && (view === "restore" || view === "copy" || view === "stopped" || view === "verify" || view === "switch")) {
    body = <PanelSection title="Recovery point not found" description="Select a fictional recovery point belonging to this database." />;
    left = secondary("Back to backups", () => next("list"));
  } else if (view === "list") {
    body = <>
      <div className={CARD}>
        <p className="text-sm text-ink-mute">Last successful backup</p>
        <p className="mt-1 font-semibold">No verified backup reported</p>
      </div>
      <button type="button" className="my-4 flex w-full items-center justify-between gap-2 border-y border-line py-4 text-left" onClick={() => next("schedule")}>
        <span><strong>Automatic backups</strong><span className="block text-sm text-ink-mute">Manifest requests {resolvePolicies(manifest).backup}. A request is not proof of a backup.</span></span>
        <ChevronRight aria-hidden="true" size={18} />
      </button>
      <PanelSection title="Restore to a copy" description="Choose a fictional recovery point to review the separate-copy workflow.">
        <ul className="divide-y divide-line">{points.map(p => <li key={p.id}>
          <button type="button" className="flex min-h-12 w-full items-center gap-3 py-2 text-left" onClick={() => next("restore", p.id)}>
            <History aria-hidden="true" size={18} /><span className="flex-1 text-sm">{backupUtc(p.at)}
              <small className="block text-ink-mute">{p.kind === "manual" ? "Manual example" : p.tier === "archived" ? "Archived example" : "Automatic example"}</small>
            </span><span className="text-xs">{gib(p.sizeBytes)}</span><ChevronRight aria-hidden="true" size={15} />
          </button>
        </li>)}</ul>
      </PanelSection>
    </>;
    left = secondary("Done", close);
    right = busy ? secondary("Review rehearsal progress", () => next("progress")) : primary("Preview backup", () => {
      dispatch({ kind: "startExport", now: new Date().toISOString() });
      next("progress");
    });
  } else if (view === "schedule") {
    body = <PanelSection title="Proposed schedule" description="One disposable database, one daily run and seven days of retention are the proposed limits, not an enabled policy.">
      <fieldset>
        <legend className="font-semibold">Daily backup time (UTC)</legend>
        {(["02:00", "14:00"] as const).map(t => <label key={t} className="my-2 flex items-center gap-3 rounded-ctl border border-line p-3 text-sm">
          <input type="radio" name="backup-time" checked={when === t} onChange={() => setWhen(t)} />{t} UTC
        </label>)}
      </fieldset>
      <Rows rows={[["Retention", "7 days (proposal)"], ["Sandbox budget cap", "Not set"], ["Storage estimate", "Not estimated"]]} />
      {flow.schedule && <p role="status" className="mt-3 text-sm">Preview recorded for {flow.schedule.dailyAtUtc} UTC. No schedule was set.</p>}
    </PanelSection>;
    right = primary("Preview schedule", () => dispatch({ kind: "proposeSchedule", dailyAtUtc: when }));
  } else if (view === "progress") {
    body = <PanelSection title="On-demand backup rehearsal" description="Step through snapshot, upload and verification without accessing a database.">
      <div className={CARD}><Archive aria-hidden="true" size={20} /><strong role="status">{run ? PHASE_LABEL[run.phase] : "No rehearsal started"}</strong></div>
      <Rows rows={[["Database label", db], ["Started", backupUtc(run?.startedAt)]]} />
      {run?.phase === "cancelled" && <p>No partial recovery point was kept.</p>}
    </PanelSection>;
    left = busy && run ? primary("Cancel rehearsal", () => dispatch({ kind: "cancelExport", runId: run.id })) : secondary("Backups", () => next("list"));
    right = busy && run ? primary("Next rehearsal step", () => dispatch({ kind: "advanceExport", runId: run.id })) : undefined;
  } else if (view === "restore") {
    body = <PanelSection title="Plan a separate copy" description="The app would keep using the original. Later writes are not included in the recovery point.">
      <Rows rows={[["Recovery point", backupUtc(point?.at)], ["Source label", db], ["Proposed name", copyName ?? "Unavailable"],
        ["Location", selectedEnv.region || "Not selected"], ["Copy cost", "Not estimated"], ["Provisioning", "Not run"]]} />
      {flow.copy && <p className="mt-3 text-sm">A copy rehearsal is already open. Clear it before starting another.</p>}
    </PanelSection>;
    right = primary("Review copy rehearsal", () => {
      if (!point || !copyName || flow.copy) return;
      dispatch({ kind: "planCopy", pointId: point.id, name: copyName });
      next(restorePreviewDestination(point.tier === "archived"), point.id);
    }, flow.copy ? "Clear the current rehearsal first." : !copyName ? "Choose a unique copy name." : undefined);
    if (flow.copy) left = secondary("Open current rehearsal", () => next(
      flow.copy?.phase === "stopped" ? "stopped" : flow.copy?.phase === "planned" ? "copy" : "verify", flow.copy?.pointId,
    ));
  } else if (view === "copy" || view === "stopped") {
    body = <PanelSection title={copy?.phase === "stopped" ? "Archived recovery point timed out" : "Separate copy rehearsal"}
      description={copy ? "No database has been provisioned. The original remains unchanged." : "No copy rehearsal exists for this point."}>
      {copy && <Rows rows={[["Recovery point", backupUtc(point?.at)], ["Proposed copy", copy.name], ["Original", db]]} />}
    </PanelSection>;
    left = copy && (copy.phase === "planned" || copy.phase === "stopped") ? primary("Cancel copy rehearsal", () => {
      dispatch({ kind: "cancelCopy", pointId: copy.pointId });
      next("list");
    }) : secondary("Backups", () => next("list"));
    right = copy?.phase === "planned" ? primary("Review readback", () => {
      dispatch({ kind: "reviewCopy", pointId: copy.pointId });
      next("verify", copy.pointId);
    }) : undefined;
  } else if (view === "verify") {
    const reviewable = copy?.phase === "reviewed" || copy?.phase === "checked";
    body = <PanelSection title="Read-only copy check plan" description="A matching artifact would not prove that the application works. No copy or application checks have been run.">
      <Rows rows={[["Proposed copy", copy?.name ?? "No rehearsal started"], ["Service", service?.name ?? "No SQL consumer"], ["Actual readback", "Not run"]]} />
      {copy?.phase === "checked" && <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm">{REHEARSAL_COPY_CHECKS.map(check => <li key={check}>{check}</li>)}</ol>}
      {copy?.phase === "checked" && <Button className="mt-4" onClick={() => next("switch", copy.pointId)}>Review connection change</Button>}
    </PanelSection>;
    if (reviewable && copy) {
      left = primary("Discard copy rehearsal", () => { dispatch({ kind: "discardCopy", pointId: copy.pointId }); next("list"); });
      if (copy.phase === "reviewed") right = primary("Review copy checks", () => dispatch({ kind: "reviewChecks", pointId: copy.pointId }),
        !service ? "A SQL consumer is required to review the check path." : undefined);
    }
  } else if (view === "switch") {
    body = <PanelSection title="Read-only connection review" description="Switching is disabled. Newer writes would still be in the original database.">
      <Rows rows={[["Service", service?.name ?? "No SQL consumer"], ["Current database", db], ["Proposed copy", copy?.name ?? "No rehearsal started"],
        ["Copy and app checks", "Not run"], ["Pending switch", "None submitted"]]} />
    </PanelSection>;
    right = secondary("Review approval requirements", () => next("approval"));
  } else {
    body = <PanelSection title="No recorded connection switch"
      description="There is no switch request to submit, approve or withdraw here. A future switch needs verified app checks, stable binding keys, a plan for newer writes, and separate approval." />;
    left = secondary("Backups", () => next("list"));
  }

  return <>{header}<PanelBody><div className="mb-4 flex justify-end"><ExampleDataChip label={NOTE} /></div>
    {body}<p role="note" className="mt-5 rounded-ctl bg-inset p-3 text-xs text-ink-mute">{NOTE}</p>
  </PanelBody><PanelFooter secondary={left} primary={right} /></>;
}

export default function BackupsPanel(props: PanelProps) {
  const { selectedEnvId, selectedEnv, project } = useProjectData();
  const { boot } = useShell();
  const connection = boot?.connections?.find(c => c.id === selectedEnv?.connectionId && c.workspaceId === project.workspaceId);
  const databaseName = project.workingManifest.resources.find(r => r.id === props.params.resource)?.name;
  const contextKey = JSON.stringify([project.workspaceId, project.id, selectedEnvId, connection?.id, props.params.resource, databaseName]);
  if (selectedEnv?.id === selectedEnvId && selectedEnv?.projectId === project.id &&
    (connection?.provider === "sandbox" || connection?.provider === "localstack")) {
    return <BackupPanelView key={contextKey} {...props} />;
  }
  return <VerifiedBackupsPanel key={contextKey} {...props} connection={connection} />;
}
