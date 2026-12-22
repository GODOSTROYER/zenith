import { describe, expect, it } from "vitest";
import type { DeploymentLogSnapshot } from "@/lib/view/deployment-log-journal";
import { deploymentJournalCopy, journalLoadedCount, journalUtcTime } from "@/lib/view/deployment-journal-copy";

const snapshot = { view:"deployment", origin:"workflow-journal", runStatus:"failed", buildStep:"done", limited:false } as const;
const t = Date.UTC(2026,11,19);
describe("read-only journal source, chronology and bounds", () => {
  it("formats event instants in UTC across local date boundaries, keeping full metadata separate from the clock", () => {
    expect(journalUtcTime("2026-12-19T00:15:17.250+05:30")).toEqual({
      iso:"2026-12-18T18:45:17.250Z",date:"18 Dec 2026",clock:"18:45:17",full:"18 Dec 2026, 18:45:17 UTC",
    });
    expect(journalUtcTime("2024-02-29T19:45:00-08:00")?.date).toBe("01 Mar 2024");
    for(const unsafe of ["2026-02-29T00:00:00Z","2026-12-18 13:00:17","2026-12-18T13:00:17-00:00", "not real", "token", undefined])
      expect(journalUtcTime(unsafe)).toBeUndefined();
  });
  it("never turns a load into a time estimate, local run into a cloud feed, or unknown into zero", () => {
    const workflow=deploymentJournalCopy(snapshot,t);
    expect(workflow.sourceLabel).toBe("Zenith workflow events");
    expect(workflow.scopeNote).toMatch(/Provider build output and application logs are not included/);
    expect(workflow.checked).toBeUndefined();
    const local=deploymentJournalCopy({...snapshot,origin:"engine-journal",checkedAt:"2026-12-18T13:00:17Z"},t);
    expect(local.checked?.full).toBe("18 Dec 2026, 13:00:17 UTC");
    expect(local.scopeNote).toMatch(/may be simulated/);
    expect(deploymentJournalCopy({...snapshot,checkedAt:"2099-12-18T13:00:17Z"},t).checked).toBeUndefined();
    expect(journalLoadedCount(1)).toBe("1 loaded entry");
    expect(journalLoadedCount(3,1)).toBe("1 of 3 loaded entries matches");
    expect(journalLoadedCount(3,0)).toBe("0 of 3 loaded entries match");
    expect(journalLoadedCount(3,3)).toBe("All 3 loaded entries match");
    expect(journalLoadedCount(1,1)).toBe("The loaded entry matches");
    expect(journalLoadedCount(0,0)).toBe("No entries loaded to match");
    expect(journalLoadedCount(0)).toBe("0 loaded entries");
    for(const n of [NaN,-1,1.5]) expect(journalLoadedCount(n)).toBe("Entry count unavailable");
    expect(journalLoadedCount(2,3)).toBe("Entry count unavailable");
  });
  it("distinguishes absent, skipped, pending, interrupted, failed and completed build status, without promising provider output", () => {
    const build=(step:DeploymentLogSnapshot["buildStep"], runStatus:DeploymentLogSnapshot["runStatus"]="failed", limited=false)=>
      deploymentJournalCopy({...snapshot,view:"build",buildStep:step,runStatus,limited});
    expect(build(null).emptyTitle).toBe("No recorded build step");
    expect(build("skipped").emptyTitle).toBe("Build skipped");
    expect(build("skipped").emptyDetail).toBe("Choose All events to check other steps.");
    expect(build("pending","planning").emptyTitle).toBe("Build not started");
    expect(build("pending","cancelled").emptyTitle).toBe("No build start recorded");
    expect(build("running","cancelled").emptyDetail).toMatch(/ended.*still marked running/);
    expect(build("running","applying").emptyDetail).toMatch(/latest recorded build status is running/i);
    expect(build("failed").emptyDetail).toMatch(/marked failed/);
    expect(build("done").emptyDetail).toMatch(/marked complete/);
    expect(build("done","succeeded",true).emptyTitle).toBe("No build notes in this window");
    expect(build("skipped","succeeded",true).emptyTitle).toBe("Build skipped");
    for(const status of ["failed","cancelled","succeeded","rolled_back"] as const)
      expect(deploymentJournalCopy({...snapshot,runStatus:status}).emptyTitle).toBe("No recorded events");
    expect(deploymentJournalCopy({...snapshot,runStatus:"applying"}).emptyTitle).toBe("No events in this snapshot");
  });
  it("distinguishes a bounded/partial read from total absence or completed cleanup", () => {
    expect(deploymentJournalCopy({...snapshot,limited:true}).limitsNote).toMatch(/Earlier events may be outside/);
    const incomplete=deploymentJournalCopy({...snapshot,partial:true});
    expect(incomplete.emptyTitle).toBe("No events in this window");
    expect(incomplete.limitsNote).toMatch(/Some entries could not be included/);
    expect(JSON.stringify(incomplete)).not.toMatch(/will arrive|streaming|entire history|cleanup|retained for \d+ days/i);
  });
});
