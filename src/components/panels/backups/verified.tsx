"use client";
import { ArrowRight, CheckCircle, Database, History, RotateCcw } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import type { PanelProps } from "@/components/panels/registry";
import { useProjectData } from "@/components/shell/project-context";
import { useScopedActionPlan } from "@/components/deploy/use-scoped-action-plan";
import { Button } from "@/components/ui/button";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { PanelBody, PanelFooter, PanelHeader, PanelSection } from "@/components/ui/panel";
import { useJson } from "@/lib/client/api";
import type { CloudConnection, Revision } from "@/lib/domain/types";
import { money } from "@/lib/view/cost";
import { matchingRevision } from "@/lib/view/deploys-inspect";
import { backupUtc, backupView, type BackupView } from "@/lib/view/backup-surface";
import { REHEARSAL_COPY_CHECKS } from "@/lib/view/backup-rehearsal";
import {
  backupPolicyView, draftCopyName, exportStatus, matchingCopyReceipts, matchingDatabase,
  restoreCutoverReview, verifiedDatabaseExports, type BackupResourcePage, type PortabilityEvidence,
} from "@/lib/view/verified-backups";

function Rows({ rows }: { rows: readonly (readonly [string, ReactNode])[] }) {
  return <KeyValueList divided>{rows.map(([label, value]) => <KeyValueRow key={label} label={label} value={<span className="whitespace-normal break-words text-right">{value}</span>} />)}</KeyValueList>;
}

const request = (mode?: "none" | "daily" | "hourly") => mode ?? "Not available";
const gib = (bytes: number) => bytes < 1024 ** 2 ? Math.round(bytes / 1024) + " KiB" : (bytes / 1024 ** 2).toFixed(1) + " MiB";
const operationHref = (id: string) => `/platform/operations/${encodeURIComponent(id)}`;

/** The live panel reads existing, verified receipts. It does not initiate provider operations. */
export function VerifiedBackupsPanel({ params, close, connection }: PanelProps & { connection?: CloudConnection }) {
  const { project, selectedEnv, selectedEnvId, manifestHash } = useProjectData();
  const { set, open } = usePanelRoute();
  const env = selectedEnv?.id === selectedEnvId && selectedEnv?.projectId === project.id ? selectedEnv : undefined;
  const scope = { workspaceId: project.workspaceId, projectId: project.id, environmentId: env?.id ?? "" };
  const revisionId = env?.deployedRevisionId;
  const liveRead = useJson<{ revision: Revision }>(revisionId ? `/api/revisions/${encodeURIComponent(revisionId)}` : null);
  const live = matchingRevision(liveRead.error ? undefined : liveRead.data?.revision, project.id, revisionId)?.manifest;
  const query = new URLSearchParams({ workspace: project.workspaceId });
  const platform = env && connection?.workspaceId === project.workspaceId && connection?.id === env.connectionId && connection.platformConnectionId
    ? `/api/platform/v1/environments/${encodeURIComponent(env.id)}` : undefined;
  const inventory = useJson<BackupResourcePage>(platform ? platform + "/resources?" + query : null);
  const portability = useJson<PortabilityEvidence>(platform ? platform + "/portability?" + query : null);
  const loadError = Boolean(portability.error || inventory.error || liveRead.error);
  const currentInventory = loadError || !platform ? undefined : inventory.data;
  const currentPortability = loadError || !platform ? undefined : portability.data;
  const dbs = [...new Map([...(live?.resources ?? []), ...project.workingManifest.resources].filter(r => r.kind === "postgres" || r.kind === "redis").map(r => [r.id, r])).values()];
  const database = dbs.find(r => r.id === params.resource);
  const liveDatabase = live?.resources.find(r => r.id === database?.id && r.kind === database?.kind);
  const sourceRow = matchingDatabase(currentInventory, scope.environmentId, liveDatabase);
  const policies = backupPolicyView(project.workingManifest, liveDatabase ? live : undefined, sourceRow);
  const exports = verifiedDatabaseExports(currentPortability, sourceRow, scope);
  const copies = matchingCopyReceipts(currentPortability, scope, exports);
  const receipt = copies.find(c => c.record.id === params.restore && (params.backup === undefined || c.point.id === params.backup));
  const backedUp = exportStatus(exports, params.backup);
  const view = backupView(params.view);
  const proposalName = liveDatabase && draftCopyName(liveDatabase.name, project.workingManifest, live);
  const plan = useScopedActionPlan(view === "restore" && backedUp && liveDatabase?.kind === "postgres" && proposalName && env ? {
    actionId: "system.addResource",
    call: { input: { name: proposalName, kind: "postgres", size: liveDatabase.size, ownership: "managed" }, scope: { projectId: project.id, environmentId: env.id } },
    revisionToken: manifestHash,
  } : undefined);

  const next = (v: BackupView, backup?: string, restore?: string, service?: string) =>
    set({ view: v === "list" ? undefined : v, backup, restore, service });
  const back = () => view === "list" ? close() : next("list");
  const header = (title: string) => <PanelHeader variant="task" title={title} onBack={back} breadcrumb={[project.name, env?.name ?? "Environment", database?.name ?? "Backups"]} />;
  const loading = Boolean(platform && (portability.loading || inventory.loading || liveRead.loading));
  const readNote = !platform ? "This connection does not have a linked portability history."
    : loadError ? "Authorized backup records could not be read. No backup or restore is inferred."
      : currentInventory?.nextCursor ? "The resource inventory is incomplete. No record is treated as belonging to this database."
        : loading ? "Checking stored portability evidence…"
          : !sourceRow ? "This deployed database could not be matched to a unique platform resource."
            : currentPortability?.truncated ? "Showing the latest returned records. Older exports and restores may not be listed."
              : undefined;
  const done = <Button onClick={back}>{view === "list" ? "Done" : "Back to backups"}</Button>;
  if (!database || !env) return <>{header("Backups")}
    <PanelBody><PanelSection title="Choose a database" description="Only evidence for the selected project, environment and database is shown.">
      {dbs.map(db => <Button key={db.id} icon={<Database aria-hidden="true" />} onClick={() => open("backups", { resource: db.id })}>{db.name}</Button>)}
      {!dbs.length && <p>No compatible databases are in this project.</p>}
    </PanelSection></PanelBody><PanelFooter secondary={done} />
  </>;

  const target = receipt && live?.resources.find(r => {
    const match = matchingDatabase(currentInventory, env.id, r);
    return match?.id === receipt.record.targetResourceId && match?.node.address === receipt.record.targetAddress;
  });
  const consumers = live?.services.filter(s => live?.bindings.some(b => b.from === s.id && b.to === liveDatabase?.id && b.capability === "sql")) ?? [];
  const app = consumers.find(s => s.id === params.service);
  const cutover = live && liveDatabase && target && app && receipt?.verdict === "verified" ?
    restoreCutoverReview({ manifest: live, source: liveDatabase, target, serviceId: app.id, environment: env }) : undefined;
  const heading: Record<BackupView, string> = { list: "Backups", schedule: "Backup policy", progress: "Export status", restore: "Plan a test copy",
    copy: "Restore status", stopped: "Restore status", verify: "Copy readback", switch: "Review connection change", approval: "Switch approval", verified: "Switch status" };
  let body: ReactNode, primary: ReactNode;
  if (view === "list" || view === "schedule") {
    body = <>
      <PanelSection title="Backup policy" description="A manifest request and provider retention are not proof of a recoverable backup.">
        <Rows rows={[
          ["Draft request", request(policies.draft)], ["Deployed request", request(policies.deployed)],
          ["Observed provider retention", policies.retention ? `${policies.retention.days} days · ${backupUtc(policies.retention.observedAt)}` : "Not verified"],
        ]} />
      </PanelSection>
      <PanelSection title="Recorded verified exports" description="A portability export is an artifact read back at verification time, not a scheduled recovery window. A current usable artifact is not guaranteed.">
        {exports.length ? <ul className="divide-y divide-line">{exports.map(p => <li key={p.id}>
          <button type="button" className="flex min-h-11 w-full items-center gap-3 py-2 text-left" onClick={() => next("progress", p.id)}>
            <History size={18} aria-hidden="true" /><span className="min-w-0 flex-1">Verified {backupUtc(p.verifiedAt)}</span>
            <span className="text-xs text-ink-mute">{gib(p.byteSize)}</span><ArrowRight aria-hidden="true" size={16} />
          </button>
        </li>)}</ul> : <p className="text-sm text-ink-mute">No verified export is shown for this database.</p>}
      </PanelSection>
      {!!copies.length && <PanelSection title="Recorded test restores" description="The readback compares content, not whether the live app works against the copy.">
        {copies.map(({ record, verdict, point }) => <Button key={record.id} className="mb-2 w-full justify-start" onClick={() => next("verify", point.id, record.id)}>
          {record.targetAddress} · {verdict === "verified" ? "Verified readback" : "Mismatch"}
        </Button>)}
      </PanelSection>}
    </>;
  } else if (view === "progress" || view === "restore") {
    if (!backedUp) body = <PanelSection title="Verified export unavailable" description="The selected export is not a verified record for this database. This screen cannot infer a running upload." />;
    else if (view === "progress") {
      body = <PanelSection title="Artifact readback recorded" description="The worker read and verified this export at the time shown. It did not verify a current restore or app cutover.">
        <Rows rows={[["Verified at", backupUtc(backedUp.point.verifiedAt)], ["Artifact size", gib(backedUp.point.byteSize)], ["Database", database.name]]} />
        <Link className="mt-4 inline-flex text-sm text-signal-text underline" href={operationHref(backedUp.point.operationId)}>View export operation</Link>
      </PanelSection>;
      primary = <Button variant="primary" onClick={() => next("restore", backedUp.point.id)}>Review test copy</Button>;
    } else {
      body = <PanelSection title="Separate empty database" description="This is a draft resource plan only. It does not allocate a database, import the artifact, or modify the original.">
        <Rows rows={[["Source", database.name], ["Export verified at", backupUtc(backedUp.point.verifiedAt)], ["Proposed name", proposalName ?? "Unavailable"],
          ["Location", env.region || "Not set"], ["Draft copy cost change", plan.plan && !plan.plan.blocked && Number.isFinite(plan.plan.costDeltaUsd) ? money(plan.plan.costDeltaUsd, { sign: true, perMonth: true }) + " rough est." : "Not estimated"]]} />
        <p className="mt-3 text-sm text-ink-mute">{plan.plan?.blocked ?? (plan.failed ? "The draft plan could not be read." : plan.loading ? "Checking the draft plan…" : "A separate exact approved import into a new empty database is required.")}</p>
        <p className="mt-2 text-sm text-ink-mute">No cost cap is configured for this review. The draft estimate excludes artifact storage, traffic and delivery. Changes made after the database export are not in it.</p>
      </PanelSection>;
    }
  } else if (view === "copy" || view === "stopped" || view === "verify" || view === "switch") {
    if (!receipt) body = <PanelSection title="No matching restore verdict" description="No completed readback record was found for this copy and source. Running imports may be tracked in Platform Operations." />;
    else if (view === "switch") body = <PanelSection title="Read-only cutover review" description="No switch will be submitted. The original database remains in place.">
      {cutover ? <>
        <Rows rows={[["Service", cutover.service], ["Current", cutover.current], ["Proposed", cutover.proposed], ["Current connection keys", cutover.fromKeys.join(", ")], ["Proposed connection keys", cutover.proposedKeys.join(", ")]]} />
        {cutover.keysChange && <p className="mt-3 text-sm text-err">One or more connection keys would change. A URL alias alone does not keep every generated key stable.</p>}
        {!!cutover.keyConflicts.length && <p className="mt-3 text-sm text-err">Proposed keys already in use: {cutover.keyConflicts.join(", ")}.</p>}
        {cutover.otherConsumers > 0 && <p className="mt-3 text-sm text-ink-mute">{cutover.otherConsumers} other node(s) still use the original database. Review their writers separately.</p>}
        <p className="mt-3 text-sm text-ink-mute">{cutover.blocked}</p>
      </> : <>
        <p className="mb-3 text-sm text-ink-mute">{!target ? "The copy is not confirmed as part of the current deployed definition." : "Choose a service that currently binds to the original database."}</p>
        {target && consumers.map(s => <Button key={s.id} onClick={() => next("switch", receipt.point.id, receipt.record.id, s.id)}>{s.name}</Button>)}
      </>}
    </PanelSection>;
    else {
      body = <PanelSection title={receipt.verdict === "verified" ? "Recorded content matched" : "Recorded content did not match"} description="Verification was an independent readback against the recorded export. It did not test the application’s connection or writers.">
        <Rows rows={[["Copy", receipt.record.targetAddress], ["Export verified", backupUtc(receipt.point.verifiedAt)], ["Copy readback at", backupUtc(receipt.record.verifiedAt)],
          ["Digest comparison", receipt.verdict === "verified" ? <span className="inline-flex items-center gap-1"><CheckCircle aria-hidden="true" size={14} />Matched</span> : "Mismatch"], ["Live app checks", "Not run"]]} />
        {receipt.verdict === "verified" && <details className="mt-4 text-sm">
          <summary className="cursor-pointer font-semibold">Read-only checks still needed</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5">{REHEARSAL_COPY_CHECKS.map(check => <li key={check}>{check}</li>)}</ol>
        </details>}
        <Link href={operationHref(receipt.record.operationId)} className="mt-4 inline-flex text-sm text-signal-text underline">View restore operation</Link>
      </PanelSection>;
      if (receipt.verdict === "verified") primary = <Button onClick={() => next("switch", receipt.point.id, receipt.record.id)}>Review connection change</Button>;
    }
  } else body = <PanelSection title="No recorded connection switch" description="A restore readback is not a switch, and no matching pending switch is linked to this copy. There is nothing to approve or withdraw here." />;

  return <>{header(heading[view])}
    <PanelBody>
      {readNote && <p role="status" className="mb-3 text-sm text-ink-mute">{readNote}</p>}
      {loadError && <Button icon={<RotateCcw aria-hidden="true" size={16} />} size="sm" className="mb-3" onClick={() => { inventory.refresh(); portability.refresh(); liveRead.refresh(); }}>Refresh evidence</Button>}
      {body}
    </PanelBody><PanelFooter secondary={done} primary={primary} /></>;
}
