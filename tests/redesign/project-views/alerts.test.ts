import { describe, it, expect } from "vitest";
import type { AlertEvent } from "@/lib/domain/types";
import { breachWindow, chartPoints, cpuBarWidth, logsSince, recentAlertRows, selectIncident } from "@/lib/view/project-views-alerts";
const now="2026-12-17T12:00:00.000Z";
const fired:AlertEvent={id:"alert-1",ruleId:"rule",projectId:"p",environmentId:"env",firedAt:"2026-12-17T11:53:00.000Z",summary:"API latency",severity:"high",detail:"Latency above threshold",simulated:true};
describe("alerts and health",()=>{
  it("opens logs at an actual alert's start, not the synthetic chart's timestamp",()=>{
    expect(logsSince(selectIncident([fired]),now)).toBe(fired.firedAt);
    expect(selectIncident([])).toEqual({kind:"clear"});
    expect(logsSince(selectIncident([]),now)).toBe("2026-12-17T11:45:00.000Z");
  });
  it("does not duplicate an ongoing incident in the recent list and labels closed ones by resolution date",()=>{
    const closed={...fired,id:"alert-2",resolvedAt:"2026-12-16T23:59:00Z"};
    expect(recentAlertRows([fired],[fired,closed],now).map(r=>[r.id,r.line])).toEqual([["alert-1","11:53 · Ongoing"],["alert-2","Yesterday · Resolved"]]);
  });
  it("hides a cleared threshold breach and clamps invalid CPU readings",()=>{
    const points=chartPoints([{t:"invalid",v:99},{t:now,v:10},{t:"2026-12-17T12:01:00Z",v:12}]);
    expect(breachWindow(points,11)).toEqual({from:Date.parse(now)});
    expect(breachWindow(points,12)).toBeUndefined();
    expect([undefined,Infinity,-2,160].map(cpuBarWidth)).toEqual([0,0,0,100]);
  });
});
