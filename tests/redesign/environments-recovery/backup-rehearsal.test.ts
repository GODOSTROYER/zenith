import { describe, expect, it } from "vitest";
import { rehearseBackup, rehearsalPoint, rehearsalPoints, startBackupRehearsal } from "@/lib/view/backup-rehearsal";

const scope = { workspaceId: "ws", projectId: "p", environmentId: "sandbox", resourceId: "db", sourceName: "ledger" };
const now = "2026-12-17T05:00:00Z";

describe("local backup rehearsal", () => {
  it("records only the proposed UTC time and fixed seven-day limit", () => {
    const base = startBackupRehearsal(scope);
    const next = rehearseBackup(base, { kind: "proposeSchedule", dailyAtUtc: "14:00" });
    expect(next.schedule).toEqual({ dailyAtUtc: "14:00", retentionDays: 7 });
    expect(rehearseBackup(next, { kind: "proposeSchedule", dailyAtUtc: "25:70" as "02:00" })).toBe(next);
    expect(base.schedule).toBeUndefined();
    expect(next.examplePoints).toBe(base.examplePoints);
  });

  it("does not publish a partial snapshot, and cancellation cannot complete it later", () => {
    const base = startBackupRehearsal(scope);
    const running = rehearseBackup(base, { kind: "startExport", now });
    const oldId = running.run!.id;
    expect(rehearsalPoint(running, oldId)).toBeUndefined();
    expect(rehearseBackup(running, { kind: "startExport", now })).toBe(running);
    const uploading = rehearseBackup(running, { kind: "advanceExport", runId: oldId });
    const cancelled = rehearseBackup(uploading, { kind: "cancelExport", runId: oldId });
    expect(cancelled.run?.phase).toBe("cancelled");
    expect(rehearsalPoint(cancelled, oldId)).toBeUndefined();
    expect(rehearseBackup(cancelled, { kind: "advanceExport", runId: oldId })).toBe(cancelled);
    const retry = rehearseBackup(cancelled, { kind: "startExport", now });
    expect(retry.run!.id).not.toBe(oldId);
    expect(rehearseBackup(retry, { kind: "cancelExport", runId: oldId })).toBe(retry);
  });

  it("lists only a newly completed synthetic point, not one still verifying", () => {
    let s = rehearseBackup(startBackupRehearsal(scope), { kind: "startExport", now });
    const runId = s.run!.id;
    for (const phase of ["upload", "verify", "ready"]) {
      s = rehearseBackup(s, { kind: "advanceExport", runId });
      expect(s.run?.phase).toBe(phase);
      expect(rehearsalPoints(s)).toHaveLength(phase === "ready" ? 4 : 3);
    }
    expect(rehearsalPoint(s, runId)).toMatchObject({ at: now, kind: "manual", tier: "recent" });
    expect(rehearseBackup(s, { kind: "cancelExport", runId })).toBe(s);
    const foreign = startBackupRehearsal({ ...scope, environmentId: "other" });
    expect(rehearsalPoint(foreign, runId)).toBeUndefined();
    expect(rehearsalPoint(foreign, s.examplePoints[0].id)).toBeUndefined();
  });

  it("does not treat an archived, foreign, or cancelled plan as usable for checks", () => {
    const base = startBackupRehearsal(scope);
    const archived = base.examplePoints[2].id;
    const recent = base.examplePoints[0].id;
    expect(rehearseBackup(base, { kind: "planCopy", pointId: "other", name: "ledger-restore" })).toBe(base);
    expect(rehearseBackup(base, { kind: "planCopy", pointId: recent, name: "bad name" })).toBe(base);
    expect(rehearseBackup(base, { kind: "planCopy", pointId: recent, name: "ledger" })).toBe(base);
    const stopped = rehearseBackup(base, { kind: "planCopy", pointId: archived, name: "ledger-restore" });
    expect(stopped.copy?.phase).toBe("stopped");
    expect(rehearseBackup(stopped, { kind: "reviewCopy", pointId: archived })).toBe(stopped);
    expect(rehearseBackup(stopped, { kind: "reviewChecks", pointId: archived })).toBe(stopped);
    expect(rehearseBackup(stopped, { kind: "cancelCopy", pointId: recent })).toBe(stopped);
    const cancelled = rehearseBackup(stopped, { kind: "cancelCopy", pointId: archived });
    expect(cancelled.copy).toBeUndefined();
    expect(rehearsalPoint(cancelled, archived)).toBeDefined();
  });

  it("allows planning checks and discarding only the exact reviewed copy", () => {
    const base = startBackupRehearsal(scope);
    const pointId = base.examplePoints[0].id;
    const started = rehearseBackup(base, { kind: "planCopy", pointId, name: "ledger-restore" });
    expect(rehearseBackup(started, { kind: "reviewChecks", pointId })).toBe(started);
    expect(rehearseBackup(started, { kind: "discardCopy", pointId })).toBe(started);
    const reviewed = rehearseBackup(started, { kind: "reviewCopy", pointId });
    const checked = rehearseBackup(reviewed, { kind: "reviewChecks", pointId });
    expect(checked.copy).toEqual({ pointId, name: "ledger-restore", phase: "checked" });
    expect(rehearseBackup(checked, { kind: "discardCopy", pointId: base.examplePoints[1].id })).toBe(checked);
    const discarded = rehearseBackup(checked, { kind: "discardCopy", pointId });
    expect(discarded.copy).toBeUndefined();
    expect(discarded.examplePoints).toBe(base.examplePoints);
  });
});
