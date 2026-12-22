import { describe, expect, it } from "vitest";
import { recoveryRetryCopy, stoppedReleaseRecord, stoppedRetryReason } from "@/lib/view/deployment-recovery-copy";

const d = { projectId: "project-portfolio", environmentId: "staging" };
const env = { id: d.environmentId, projectId: d.projectId };
const withPointer = { ...env, deployedRevisionId: "rev-2" };
const row = { id: "rev-2", number: 2 };
const bundle = (rows: (typeof row & {projectId?:string})[] = [row]) => ({projectId:d.projectId, revisions:rows});

describe("stopped recovery display receipts", () => {
  it("distinguishes a checked empty release record, an unresolved pointer, and an unavailable environment", () => {
    expect(stoppedReleaseRecord(d, env, bundle())).toEqual({state:"no-release", label:"No release recorded"});
    expect(stoppedReleaseRecord(d, withPointer, bundle([]))).toEqual({state:"revision-unavailable", label:"Recorded revision unavailable"});
    expect(stoppedReleaseRecord(d, undefined, bundle())).toEqual({state:"environment-unavailable", label:"Environment unavailable"});
    expect(stoppedReleaseRecord(d, withPointer, bundle())).toEqual({state:"recorded", label:"Recorded revision 2", number:2});
    expect(stoppedReleaseRecord(d, withPointer, undefined).state).toBe("revision-unavailable");
    expect(stoppedReleaseRecord(d, { ...env, deployedRevisionId:"" }, bundle()).state).toBe("revision-unavailable");
  });

  it("never substitutes the attempt revision or joins foreign, ambiguous or corrupt projections", () => {
    for (const otherEnv of [{...env, projectId:"other"}, {...env, id:"production"}])
      expect(stoppedReleaseRecord(d, otherEnv, bundle()).state).toBe("environment-unavailable");
    expect(stoppedReleaseRecord(d, env, {...bundle(), projectId:"other"}).state).toBe("environment-unavailable");
    for(const rows of [
      [row, {...row, number:3}], [{...row, projectId:"other"}], [{...row, number:0}],
      [{...row, number:NaN}], [{id:"attempted-revision", number:4}],
    ]) expect(stoppedReleaseRecord(d, withPointer, bundle(rows)).state).toBe("revision-unavailable");
    expect(stoppedReleaseRecord(d, withPointer, bundle([{...row, projectId:d.projectId}])).state).toBe("recorded");
  });

  it("keeps actor, target, baseline, persisted snapshot and repeatability restrictions distinct", () => {
    const meanings: Record<string,RegExp> = {
      eligible: /new local Sandbox run.*not your current draft/,
      "scope-mismatch": /original workspace and environment/,
      "editor-required": /workspace editor/,
      "unsupported-target": /healthy local Sandbox/,
      "target-unrecorded": /original target/,
      "target-changed": /no longer matches/,
      "not-stopped": /failed or cancelled/,
      "newer-attempt": /latest attempt/,
      "active-attempt": /active attempt to finish/,
      "baseline-changed": /starting point/,
      "production-approval": /separate approval/,
      "revision-unavailable": /original saved revision/,
      "revision-unsupported": /every part/,
      "revision-invalid": /current draft/,
      "baseline-unavailable": /recorded revision is unavailable for comparison/,
      "stateful-deletion": /stateful resources/,
      "review-changed": /again/,
    };
    for (const [reason, needle] of Object.entries(meanings))
      expect(stoppedRetryReason({state:reason==="eligible"?"eligible":"blocked",reason})).toMatch(needle);
    expect(recoveryRetryCopy("unsupported-target").detail).not.toMatch(/AWS|account permissions/i);
    expect(recoveryRetryCopy("eligible",3).actionLabel).toBe("Review retry of revision 3");
    expect(recoveryRetryCopy("ready").detail).toBe(recoveryRetryCopy("eligible").detail);
    expect(recoveryRetryCopy("role_required").detail).toBe(recoveryRetryCopy("editor-required").detail);
    for (const num of [NaN,0,-1,Infinity,3.5,Number.MAX_SAFE_INTEGER+1])
      expect(recoveryRetryCopy("eligible",num).actionLabel).toBe("Review retry of recorded revision");
  });

  it("never carries forward a positive through a pending, stale, forbidden, malformed or unrecognized result", () => {
    const negative = recoveryRetryCopy("unavailable").detail;
    for(const state of ["unavailable", "blocked", "invalid"]) expect(stoppedRetryReason({state,reason:"eligible"})).toBe(negative);
    for(const state of ["checking","stale"]) expect(stoppedRetryReason({state,reason:"eligible"})).toBe(recoveryRetryCopy(state).detail);
    expect(stoppedRetryReason({state:"eligible",reason:"editor-required"})).toBe(negative);
    for(const unknown of ["provider reply: Token=must-not-display", "__proto__", "constructor", {message:"secret"}]) {
      expect(recoveryRetryCopy(unknown).detail).toBe(negative);
      expect(stoppedRetryReason({state:"blocked",reason:unknown})).toBe(negative);
    }
  });
});
