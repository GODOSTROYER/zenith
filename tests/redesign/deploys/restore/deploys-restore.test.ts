import { describe, expect, it } from "vitest";
import { fmtUsd } from "@/lib/format";
import {
  capacityRows,
  capacityText,
  dayLabel,
  estimateUnchanged,
  monthlyEstimate,
  pickRestoreTarget,
  planDataNotes,
  restorableReleases,
  type ReleaseRow,
} from "@/lib/view/deploys-restore";

const rev = (n: number, deployedTo: string[] = []): ReleaseRow => ({
  id: `rev-${n}`,
  number: n,
  message: `Revision ${n} message`,
  author: { name: "Maya" },
  createdAt: "2026-12-15T09:41:00.000Z",
  deployedTo,
});

describe("restorableReleases", () => {
  const rows = [rev(4), rev(3, ["env-prod"]), rev(2, ["env-staging"]), rev(1, ["env-prod", "env-staging"])];

  it("keeps releases recorded as deployed to the environment, newest first, without the live one", () => {
    const out = restorableReleases(rows, { environmentId: "env-prod", liveRevisionId: "rev-3" });
    expect(out.map((r) => r.number)).toEqual([1]);
  });

  it("also counts a succeeded deployment of the revision in that environment", () => {
    const out = restorableReleases([...rows].reverse(), {
      environmentId: "env-prod",
      liveRevisionId: "rev-4",
      succeededRevisionIds: ["rev-2", "rev-4"],
    });
    expect(out.map((r) => r.number)).toEqual([3, 2, 1]);
  });

  it("never offers a revision that did not succeed in this environment, and drops duplicates", () => {
    const out = restorableReleases([rev(2, ["env-staging"]), rev(2, ["env-staging"]), rev(5)], {
      environmentId: "env-staging",
      liveRevisionId: undefined,
    });
    expect(out.map((r) => r.id)).toEqual(["rev-2"]);
  });
});

describe("pickRestoreTarget", () => {
  const releases = [rev(2), rev(1)];
  it("honours ?to= when it is restorable", () => {
    expect(pickRestoreTarget(releases, "rev-1")).toEqual({ target: releases[1], requestedUnavailable: false });
  });
  it("falls back to the newest release and says so when ?to= is not restorable", () => {
    expect(pickRestoreTarget(releases, "rev-9")).toEqual({ target: releases[0], requestedUnavailable: true });
  });
  it("selects the newest release without a request, and nothing from an empty list", () => {
    expect(pickRestoreTarget(releases, null)).toEqual({ target: releases[0], requestedUnavailable: false });
    expect(pickRestoreTarget([], "rev-1").target).toBeUndefined();
  });
});

describe("capacityRows", () => {
  it("diffs replicas per service, keeping removed and added services", () => {
    const rows = capacityRows(
      { services: [{ id: "a", name: "api", replicas: 3 }, { id: "w", name: "worker", replicas: 1 }] },
      { services: [{ id: "a", name: "api", replicas: 3 }, { id: "j", name: "jobs" }] }
    );
    expect(rows).toEqual([
      { serviceId: "a", label: "Api capacity", from: 3, to: 3, changed: false },
      { serviceId: "w", label: "Worker capacity", from: 1, to: null, changed: true },
      { serviceId: "j", label: "Jobs capacity", from: null, to: 1, changed: true },
    ]);
    expect(rows.map(capacityText)).toEqual(["3 → 3 instances", "1 → none", "none → 1 instance"]);
  });
});

describe("the rollback plan", () => {
  const plan = (after: number, delta: number, warnings: string[] = []) => ({
    details: ["Roll production back.", `Projected monthly cost after rollback: ${fmtUsd(after)} (estimate).`],
    warnings,
    costDeltaUsd: delta,
  });

  it("reads before → after from the plan's projection and delta", () => {
    expect(monthlyEstimate(plan(65, 0))).toEqual({ before: 65, after: 65, delta: 0 });
    expect(monthlyEstimate(plan(243.99, -3))).toEqual({ before: 246.99, after: 243.99, delta: -3 });
    expect(monthlyEstimate(plan(1234.5, 12))).toEqual({ before: 1222.5, after: 1234.5, delta: 12 });
  });

  it("gives no estimate rather than a guess when the plan does not state one", () => {
    expect(monthlyEstimate({ details: ["refused"], warnings: [], costDeltaUsd: 0 })).toBeNull();
    expect(monthlyEstimate(undefined)).toBeNull();
  });

  it("says no change only for a zero delta", () => {
    expect(estimateUnchanged(plan(65, 0))).toBe(true);
    expect(estimateUnchanged(plan(65, 0.5))).toBe(false);
    expect(estimateUnchanged(undefined)).toBe(false);
  });

  it("uses the plan's own data sentence and never claims anything about migrations", () => {
    const sentence = "Rollback restores the system definition, not data written since the last deploy.";
    const notes = planDataNotes(plan(65, 0, ["This plan deletes stateful resources.", sentence]));
    expect(notes).toEqual({ data: sentence, other: ["This plan deletes stateful resources."] });
    expect(JSON.stringify(notes)).not.toMatch(/migration/i);
    expect(planDataNotes(undefined)).toEqual({ data: undefined, other: [] });
  });
});

describe("dayLabel", () => {
  it("names today and yesterday in the viewer's zone, else a short date", () => {
    const now = new Date(2026, 11, 15, 10, 0);
    expect(dayLabel(new Date(2026, 11, 15, 0, 5).toISOString(), now)).toBe("Today");
    expect(dayLabel(new Date(2026, 11, 14, 23, 50).toISOString(), now)).toBe("Yesterday");
    expect(dayLabel(new Date(2026, 11, 4, 12).toISOString(), now)).toBe("4 Dec");
    expect(dayLabel(new Date(2025, 11, 4, 12).toISOString(), now)).toBe("4 Dec 2025");
  });
});
