/**
 * Backup and restore stubs — slice S9 (51 Backups, 52 Restore to a copy,
 * 53 Verify and reconnect).
 *
 * LIMITATIONS.md: Zenith offers no restore. The only real piece is the
 * manifest's backup *request* (`PoliciesV2.backup: none | daily | hourly`),
 * which providers honour differently (AWS RDS keeps 7 days; the Zenith provider
 * schedules none). The nearest real mechanism is the platform's `data.export` /
 * `data.import` portability (workflow environments only). Every read here is
 * example data; every write is unavailable. Never show a "Protected" claim,
 * sizes or recovery points as real.
 */
import { readStub, writeStub } from "./define";
import { EXAMPLE_NOW, daysAgo, exampleId, minutesAgo } from "./example";

export interface Backup {
  id: string;
  resourceId: string;
  at: string;
  sizeBytes: number;
  kind: "automatic" | "manual";
  /** archived backups restore more slowly */
  tier: "recent" | "archived";
  status: "ready" | "running" | "failed";
}

export interface BackupPolicy {
  resourceId: string;
  /** what the manifest asks for (`policies.backup`) */
  requested: "none" | "daily" | "hourly";
  /** who actually takes the backups */
  enforcedBy: "provider" | "zenith" | "none";
  /** "Daily at 02:00 UTC · 7 days" */
  schedule?: { dailyAtUtc: string; retentionDays: number };
  /** "Included" / not estimated */
  storageEstimate: { usdMonthly: number; basis: "catalog" | "included" } | null;
  /** true only when an enforcer exists and the last backup succeeded */
  protected: boolean;
  /** the honest sentence: "Requested: daily. AWS keeps 7 days; Zenith doesn't schedule backups." */
  note: string;
}

export interface BackupList {
  backups: Backup[];
  lastSuccessful?: Backup;
}

export interface BackupProgress {
  backupId: string;
  status: "running" | "ready" | "failed" | "cancelled";
  step: "snapshot" | "upload" | "verify";
  startedAt: string;
  /** database name ("postgres") */
  database: string;
  previous?: Backup;
}

export interface RestorePlan {
  resourceId: string;
  recoveryPoint: Backup;
  /** "postgres" */
  source: string;
  /** proposed new database name ("postgres-restore") */
  newName: string;
  /** "Zenith · us-east-1" */
  location: string;
  /** est. monthly cost of the test copy; null when it can't be priced — never assert $0 */
  testCopyUsdMonthly: number | null;
  /** project estimate after switching to the copy */
  afterSwitchUsdMonthly: number;
  notes: string[];
}

export interface RestoreProgress {
  restoreId: string;
  status: "running" | "stopped" | "ready";
  from: Backup;
  /** new database name */
  to: string;
  /** why it stopped ("The archived backup took too long to respond.") */
  error?: string;
  /** the original is untouched and the restore can be tried again */
  safeToRetry: boolean;
}

export interface CopyChecks {
  restoreId: string;
  status: "not_tested" | "running" | "passed" | "failed";
  checks: { name: string; ok: boolean; detail: string }[];
}

export interface SwitchPlan {
  restoreId: string;
  serviceId: string;
  /** the consumer's key, kept stable across the switch ("DATABASE_URL") */
  envKey: string;
  /** current target ("postgres") → after ("postgres-restore") */
  current: string;
  after: string;
  projectUsdMonthly: number;
  notes: string[];
}

const GB = 1024 ** 3;

function exampleBackups(environmentId: string, resourceId: string, now: string): Backup[] {
  /** before 02:00 UTC today's backup has not happened yet, so the newest one is yesterday's */
  const shift = now.slice(11, 16) < "02:00" ? 1 : 0;
  /** 02:00 UTC on the day `days` before `now` — "Today, 02:00 UTC" */
  const at = (days: number) => `${daysAgo(now, days + shift).slice(0, 10)}T02:00:00.000Z`;
  return [
    { id: exampleId("backup", environmentId, resourceId, 0), resourceId, at: at(0), sizeBytes: Math.round(6.4 * GB), kind: "automatic", tier: "recent", status: "ready" },
    { id: exampleId("backup", environmentId, resourceId, 1), resourceId, at: at(1), sizeBytes: Math.round(6.2 * GB), kind: "automatic", tier: "recent", status: "ready" },
    { id: exampleId("backup", environmentId, resourceId, 2), resourceId, at: at(2), sizeBytes: Math.round(6.1 * GB), kind: "automatic", tier: "archived", status: "ready" },
  ];
}

const NO_RESTORE = "Restore isn't offered by Zenith yet";

const policy = readStub(
  {
    id: "backups.policy",
    kind: "read",
    summary:
      "The backup policy of one database as it really is: what the manifest requests, who enforces it (provider, Zenith or nobody), schedule and retention when known, storage estimate, whether it is protected, and the honest sentence. Built from PoliciesV2.backup, backupRetentionFor (AWS RDS 7 days) and the Zenith provider's no-schedule note.",
    screens: ["51"],
    replaceWith: "PoliciesV2.backup (src/lib/resources/manifest-v2.ts), rds-compile.ts backupRetentionFor, providers/zenith/database.ts",
    label: "Example backup schedule — Zenith doesn't take backups yet",
  },
  (
    _environmentId: string,
    resourceId: string,
    hints: { requested?: BackupPolicy["requested"]; enforcedBy?: BackupPolicy["enforcedBy"]; note?: string } = {}
  ): BackupPolicy => ({
    resourceId,
    requested: hints.requested ?? "daily",
    // Zenith never takes backups itself; a provider may (AWS RDS keeps 7 days).
    enforcedBy: hints.enforcedBy ?? "none",
    // example only: the manifest has no backup time or retention field
    schedule: { dailyAtUtc: "02:00", retentionDays: 7 },
    // the catalog has no backup storage prices (LIMITATIONS.md) — never "Included"
    storageEstimate: null,
    // nothing verifies a successful backup, so nothing is "Protected"
    protected: false,
    note: hints.note ?? "Requested: daily. Zenith doesn't take backups itself.",
  })
);

const setPolicy = writeStub<[environmentId: string, resourceId: string, input: { dailyAtUtc: "02:00" | "14:00"; retentionDays: 7 | 14 }]>({
  id: "backups.setPolicy",
  kind: "write",
  summary:
    "Set a database's daily backup time and retention. If it becomes a manifest field it goes through plan → deploy; providers must honour it or say they can't.",
  screens: ["51"],
  replaceWith: "project.updateManifest (policies.backup only: none | daily | hourly)",
  label: "Backup schedules can't be changed yet",
});

const list = readStub(
  {
    id: "backups.list",
    kind: "read",
    summary:
      "Recovery points of one database, newest first (time, size, automatic or manual, recent or archived, status) and the last successful one. Nearest real data: platform portability exports for workflow environments; AWS RDS automated backups live in the AWS console.",
    screens: ["51", "52"],
    replaceWith: "GET /api/platform/v1/environments/:id/portability (exports, workflow environments only)",
    label: "Example backups — Zenith doesn't list backups yet",
  },
  (environmentId: string, resourceId: string, hints: { now?: string } = {}): BackupList => {
    const backups = exampleBackups(environmentId, resourceId, hints.now ?? EXAMPLE_NOW);
    return { backups, lastSuccessful: backups[0] };
  }
);

const get = readStub(
  {
    id: "backups.get",
    kind: "read",
    summary: "One recovery point of a database by id — time, size, automatic or manual, recent or archived, status — for the restore review.",
    screens: ["52", "53"],
    replaceWith: "platform portability export record (src/lib/controlplane/db/repos/portability.ts)",
    label: "Example backup — Zenith doesn't list backups yet",
  },
  (environmentId: string, backupId: string, hints: { resourceId?: string; now?: string } = {}): Backup => {
    const all = exampleBackups(environmentId, hints.resourceId ?? "", hints.now ?? EXAMPLE_NOW);
    return { ...(all.find((b) => b.id === backupId) ?? all[0]!), id: backupId };
  }
);

const create = writeStub<[environmentId: string, resourceId: string]>({
  id: "backups.create",
  kind: "write",
  summary:
    "Take a manual backup of one database now ({ backupId }) while the app keeps using it. Nearest: propose a data.export capability, approve, then start-portability (workflow environments).",
  screens: ["51"],
  replaceWith: "data.export capability (src/lib/capabilities/catalog.ts) via /api/platform/v1/capabilities/propose",
  label: "Backing up on demand isn't available yet",
});

const status = readStub(
  {
    id: "backups.status",
    kind: "read",
    summary: "Progress of one backup: snapshot → upload → verify, overall status, start time, the database and the previous backup.",
    screens: ["51"],
    replaceWith: "platform portability export status",
    label: "Example progress",
  },
  (environmentId: string, backupId: string, hints: { resourceId?: string; database?: string; now?: string } = {}): BackupProgress => {
    const now = hints.now ?? EXAMPLE_NOW;
    return {
      backupId,
      status: "running",
      step: "snapshot",
      startedAt: minutesAgo(now, 1),
      database: hints.database ?? "postgres",
      previous: exampleBackups(environmentId, hints.resourceId ?? "", now)[0],
    };
  }
);

const cancel = writeStub<[environmentId: string, backupId: string]>({
  id: "backups.cancel",
  kind: "write",
  summary: "Stop a running backup and discard the partial snapshot.",
  screens: ["51"],
  replaceWith: "none",
  label: "Cancelling a backup isn't available yet",
});

const restorePlan = readStub(
  {
    id: "backups.restorePlan",
    kind: "read",
    summary:
      "Plan restoring a recovery point into a new database next to the original: source, proposed name, location, the copy's own priced estimate (via a system.addResource plan — never assumed free) and the project estimate after switching, plus notes (later changes are not in the copy).",
    screens: ["52"],
    replaceWith: "system.addResource plan (costDeltaUsd) + data.import (src/lib/execution/portability.ts)",
    label: NO_RESTORE,
  },
  (
    environmentId: string,
    resourceId: string,
    backupId: string,
    hints: { resourceName?: string; location?: string; projectMonthlyUsd?: number; copyMonthlyUsd?: number; now?: string } = {}
  ): RestorePlan => {
    const source = hints.resourceName ?? "postgres";
    const all = exampleBackups(environmentId, resourceId, hints.now ?? EXAMPLE_NOW);
    const point = all.find((b) => b.id === backupId) ?? all[0]!;
    return {
      resourceId,
      recoveryPoint: { ...point, id: backupId },
      source,
      newName: `${source}-restore`,
      location: hints.location ?? "Zenith · us-east-1",
      // priced by the caller from the source's own size (pricing.ts) when it can; never assumed free
      testCopyUsdMonthly: hints.copyMonthlyUsd ?? null,
      afterSwitchUsdMonthly: hints.projectMonthlyUsd ?? 65,
      notes: ["Changes made after this backup won't be in the copy. You can test it before switching."],
    };
  }
);

const restoreToCopy = writeStub<[environmentId: string, resourceId: string, input: { backupId: string; newName: string }]>({
  id: "backups.restoreToCopy",
  kind: "write",
  summary:
    "Create a new database from a recovery point while the original stays live ({ restoreId, targetResourceId }): add the target resource, deploy it, then data.import into it and verify by reading it back.",
  screens: ["52"],
  replaceWith: "system.addResource + deploy.apply + data.import (PortabilityRestore, src/lib/controlplane/db/repos/portability.ts)",
  label: NO_RESTORE,
});

const restoreStatus = readStub(
  {
    id: "backups.restoreStatus",
    kind: "read",
    summary: "Progress of a restore-to-copy: running / stopped / ready, from which recovery point to which new database, the error when it stopped, and whether it is safe to retry.",
    screens: ["52"],
    replaceWith: "PortabilityRestore status (verified | mismatch)",
    label: NO_RESTORE,
  },
  (
    environmentId: string,
    restoreId: string,
    hints: { resourceId?: string; backupId?: string; to?: string; now?: string } = {}
  ): RestoreProgress => {
    const all = exampleBackups(environmentId, hints.resourceId ?? "", hints.now ?? EXAMPLE_NOW);
    const from = all.find((b) => b.id === hints.backupId) ?? all[0]!;
    // the example of the design's state 3: an archived backup is slow to read and the restore stops
    const archived = from.tier === "archived";
    return {
      restoreId,
      status: archived ? "stopped" : "running",
      from,
      to: hints.to ?? "postgres-restore",
      ...(archived ? { error: "The archived backup took too long to respond." } : {}),
      safeToRetry: true,
    };
  }
);

const cancelRestore = writeStub<[environmentId: string, restoreId: string]>({
  id: "backups.cancelRestore",
  kind: "write",
  summary: "Stop a restore-to-copy and remove the partial copy; the original is untouched.",
  screens: ["52"],
  replaceWith: "none",
  label: NO_RESTORE,
});

const copyChecks = readStub(
  {
    id: "backups.copyChecks",
    kind: "read",
    summary: "Read-only checks of a restored copy before switching (connect, read a known table, compare row counts): status and one row per check.",
    screens: ["53"],
    replaceWith: "PortabilityRestore readback verdict (verified | mismatch)",
    label: NO_RESTORE,
  },
  (_environmentId: string, restoreId: string): CopyChecks => ({ restoreId, status: "not_tested", checks: [] })
);

const runCopyChecks = writeStub<[environmentId: string, restoreId: string, serviceId: string]>({
  id: "backups.runCopyChecks",
  kind: "write",
  summary: "Run the read-only checks against a restored copy as the consuming service would (\"Run a read-only query before switching\").",
  screens: ["53"],
  replaceWith: "none",
  label: NO_RESTORE,
});

const discardCopy = writeStub<[environmentId: string, restoreId: string]>({
  id: "backups.discardCopy",
  kind: "write",
  summary: "Delete a restored copy that was not switched to (system.removeResource + deploy; the stateful-deletion policy applies).",
  screens: ["53"],
  replaceWith: "system.removeResource + deploy.apply",
  label: NO_RESTORE,
});

const switchPlan = readStub(
  {
    id: "backups.switchPlan",
    kind: "read",
    summary:
      "Plan pointing a service at the restored copy: the env key it keeps (needs bindings.envAliases so DATABASE_URL stays stable), current → after target, the project estimate, and notes (newer changes stay in the original).",
    screens: ["53"],
    replaceWith: "system.unbind + system.bind plan; bindingEnv (src/lib/domain/graph.ts)",
    label: NO_RESTORE,
  },
  (
    _environmentId: string,
    restoreId: string,
    serviceId: string,
    hints: { current?: string; after?: string; projectMonthlyUsd?: number; envKey?: string; afterEnvKey?: string } = {}
  ): SwitchPlan => {
    const envKey = hints.envKey ?? "DATABASE_URL";
    const notes = ["Changes made after the recovery point stay in the original database and won't be merged into the copy."];
    // bindingEnv() names the key after the target, so a rebind renames it until bindings can carry an alias
    if (hints.afterEnvKey && hints.afterEnvKey !== envKey)
      notes.push(`Rebinding today would rename ${envKey} to ${hints.afterEnvKey}; keeping ${envKey} needs a binding alias Zenith doesn't have yet.`);
    return {
      restoreId,
      serviceId,
      envKey,
      current: hints.current ?? "postgres",
      after: hints.after ?? "postgres-restore",
      projectUsdMonthly: hints.projectMonthlyUsd ?? 65,
      notes,
    };
  }
);

const switchConnection = writeStub<
  [environmentId: string, input: { serviceId: string; fromResourceId: string; toResourceId: string; acknowledged: true }]
>({
  id: "backups.switchConnection",
  kind: "write",
  summary:
    "Rebind a service from the original database to the restored copy and deploy it ({ deploymentId, status: awaiting_approval | applying, finalBackupId? }), keeping the consumer's env key, honouring approval, and — only once it exists — pausing writes and taking a final backup of the original first.",
  screens: ["53"],
  replaceWith: "system.unbind / system.bind + deploy.apply (approval via deploy.approve)",
  label: NO_RESTORE,
});

const withdrawSwitch = writeStub<[environmentId: string, restoreId: string]>({
  id: "backups.withdrawSwitch",
  kind: "write",
  summary:
    "Withdraw a connection switch that is waiting for production approval: cancel the parked deployment so the service stays on the original database.",
  screens: ["53"],
  replaceWith: "deploy.cancel on the deployment switchConnection parked as awaiting_approval",
  label: NO_RESTORE,
});

const approveSwitch = writeStub<[environmentId: string, restoreId: string]>({
  id: "backups.approveSwitch",
  kind: "write",
  summary:
    "Review and approve, as an owner or admin, a connection switch waiting for production approval; the deployment then rebinds the service to the restored copy.",
  screens: ["53"],
  replaceWith: "deploy.approve (admin) on the deployment switchConnection parked as awaiting_approval",
  label: NO_RESTORE,
});

export const backups = {
  policy,
  setPolicy,
  list,
  get,
  create,
  status,
  cancel,
  restorePlan,
  restoreToCopy,
  restoreStatus,
  cancelRestore,
  copyChecks,
  runCopyChecks,
  discardCopy,
  switchPlan,
  switchConnection,
  withdrawSwitch,
  approveSwitch,
} as const;
