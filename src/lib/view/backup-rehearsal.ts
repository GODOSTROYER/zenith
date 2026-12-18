/**
 * A deterministic, in-memory rehearsal for the backup panel. A fixture is a
 * label and a handful of facts, never database contents, an artifact or an
 * operation receipt. These IDs must never be sent to the portability API.
 */
export type RehearsalScope = { workspaceId: string; projectId: string; environmentId: string; resourceId: string; sourceName: string };
type RehearsalPoint = {
  id: string;
  at: string;
  sizeBytes: number;
  kind: "automatic" | "manual";
  tier: "recent" | "archived";
};
type ExportRun = {
  id: string;
  startedAt: string;
  phase: "snapshot" | "upload" | "verify" | "ready" | "cancelled";
};
type CopyReview = {
  pointId: string;
  name: string;
  phase: "planned" | "stopped" | "reviewed" | "checked";
};
type ScheduleTime = "02:00" | "14:00";
export type BackupRehearsal = {
  key: string;
  sourceName: string;
  nextRun: number;
  schedule?: { dailyAtUtc: ScheduleTime; retentionDays: 7 };
  run?: ExportRun;
  manualPoints: RehearsalPoint[];
  examplePoints: RehearsalPoint[];
  copy?: CopyReview;
};
export type BackupRehearsalEvent =
  | { kind: "proposeSchedule"; dailyAtUtc: ScheduleTime }
  | { kind: "startExport"; now: string }
  | { kind: "advanceExport" | "cancelExport"; runId: string }
  | { kind: "planCopy"; pointId: string; name: string }
  | { kind: "reviewCopy" | "cancelCopy" | "reviewChecks" | "discardCopy"; pointId: string };

export const REHEARSAL_COPY_CHECKS = [
  "Use read-only credentials provisioned for the copy, not the original.",
  "Read a known table through the service’s connection path.",
  "Compare selected counts and invariants against the recovery point.",
] as const;

const size = 1024 ** 3;
const maxManualPoints = 7;

export function startBackupRehearsal(scope: RehearsalScope): BackupRehearsal {
  const key = encodeURIComponent(JSON.stringify([scope.workspaceId, scope.projectId, scope.environmentId, scope.resourceId]));
  return {
    key, sourceName: scope.sourceName, nextRun: 1, manualPoints: [],
    examplePoints: [
      { id: "fixture-" + key + "-1", at: "2026-12-16T02:00:00Z", sizeBytes: Math.round(6.4 * size), kind: "automatic", tier: "recent" },
      { id: "fixture-" + key + "-2", at: "2026-12-15T02:00:00Z", sizeBytes: Math.round(6.2 * size), kind: "automatic", tier: "recent" },
      { id: "fixture-" + key + "-3", at: "2026-12-12T02:00:00Z", sizeBytes: Math.round(6.1 * size), kind: "automatic", tier: "archived" },
    ],
  };
}

export function rehearsalPoints(s: BackupRehearsal): RehearsalPoint[] {
  return [...s.examplePoints, ...s.manualPoints].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function rehearsalPoint(s: BackupRehearsal, id: string | undefined) {
  const points = rehearsalPoints(s);
  return id === undefined ? points[0] : points.find(p => p.id === id);
}

const pending = (run: ExportRun) => run.phase !== "ready" && run.phase !== "cancelled";

/** A cancelled snapshot never becomes listable; old IDs cannot advance a new job. */
export function rehearseBackup(s: BackupRehearsal, e: BackupRehearsalEvent): BackupRehearsal {
  switch (e.kind) {
    case "proposeSchedule":
      if (e.dailyAtUtc !== "02:00" && e.dailyAtUtc !== "14:00") return s;
      return { ...s, schedule: { dailyAtUtc: e.dailyAtUtc, retentionDays: 7 } };
    case "startExport": {
      if ((s.run && pending(s.run)) || !Number.isFinite(Date.parse(e.now))) return s;
      return { ...s, nextRun: s.nextRun + 1, run: { id: "fixture-manual-" + s.key + "-" + s.nextRun, startedAt: e.now, phase: "snapshot" } };
    }
    case "advanceExport":
    case "cancelExport": {
      const run = s.run;
      if (!run || run.id !== e.runId || !pending(run)) return s;
      const phase = e.kind === "cancelExport" ? "cancelled"
        : run.phase === "snapshot" ? "upload" : run.phase === "upload" ? "verify" : "ready";
      const manualPoints = phase === "ready" ? [{
        id: run.id, at: run.startedAt, sizeBytes: Math.round(6.5 * size), kind: "manual" as const, tier: "recent" as const,
      }, ...s.manualPoints].slice(0, maxManualPoints) : s.manualPoints;
      return { ...s, manualPoints, run: { ...run, phase } };
    }
    case "planCopy": {
      const chosen = rehearsalPoint(s, e.pointId);
      if (!chosen || e.name === s.sourceName || !/^[a-z0-9][a-z0-9-]{0,30}$/.test(e.name) || s.copy) return s;
      return { ...s, copy: { pointId: chosen.id, name: e.name, phase: chosen.tier === "archived" ? "stopped" : "planned" } };
    }
    case "reviewCopy":
    case "cancelCopy":
    case "reviewChecks":
    case "discardCopy": {
      const copy = s.copy;
      if (!copy || copy.pointId !== e.pointId) return s;
      if (e.kind === "reviewCopy" && copy.phase === "planned") return { ...s, copy: { ...copy, phase: "reviewed" } };
      if (e.kind === "reviewChecks" && copy.phase === "reviewed") return { ...s, copy: { ...copy, phase: "checked" } };
      if (e.kind === "cancelCopy" && (copy.phase === "planned" || copy.phase === "stopped")) return { ...s, copy: undefined };
      if (e.kind === "discardCopy" && (copy.phase === "reviewed" || copy.phase === "checked")) return { ...s, copy: undefined };
      return s;
    }
  }
}
