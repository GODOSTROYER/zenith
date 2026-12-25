import { describe, expect, it } from "vitest";
import { clearState } from "@/app/(product)/p/[slug]/overview/alerts/incident-card";

const state = (ruleCount: number, uncheckedRules = 0, feedFailed = false) => clearState({ envName: "production", ruleCount, uncheckedRules, feedFailed });
describe("the alerts card with no open alert", () => {
  it("says all clear only when rules exist, all are evaluated, and the feed answered", () => {
    expect(state(2)).toMatchObject({ clear: true, label: "All clear" });
    for (const s of [state(0), state(2, 1), state(2, 2), state(1, 1), state(0, 0, true), state(3, 0, true)]) {
      expect(s.clear).toBe(false);
      expect(`${s.label} ${s.title} ${s.text}`).not.toMatch(/all clear|nothing is firing/i);
    }
  });
  it("names how many rules are not evaluated", () => {
    expect(state(3, 1).text).toMatch(/^1 of 3 alert rules on production reads service health/);
    expect(state(2, 2).text).toMatch(/^All 2 alert rules on production read service health/);
    expect(state(1, 1).text).toMatch(/^The alert rule on production reads service health/);
  });
});
