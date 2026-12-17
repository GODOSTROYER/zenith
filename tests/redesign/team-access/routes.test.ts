import {describe,expect,it} from "vitest";
import {readTeamSheet,teamHref} from "@/app/(product)/workspace/team/team-url";
import {parseAuditFilters,auditApiUrl,auditEventHref,auditListHref} from "@/lib/client/team-access-audit";
describe("team and audit navigation",()=>{
 it("preserves unrelated URL state, opens one access sheet, and restores it on Back",()=>{
  expect(teamHref({kind:"member",id:"m/a"},"workspace=w&invite=1")).toBe("/workspace/team?workspace=w&member=m%2Fa");
  expect(readTeamSheet(new URLSearchParams("pending=i&invite=1"))).toEqual({kind:"pending",id:"i"});
  expect(teamHref(null,"member=m&workspace=w")).toBe("/workspace/team?workspace=w");
 });
 it("retains filters from the feed through detail and returns them to the search",()=>{
  const f=parseAuditFilters(new URLSearchParams("project=atlas&actor=user&q=release&result=ok"));
  expect(auditListHref(f)).toContain("project=atlas");
  expect(auditEventHref("audit/9",f,"2026-12-15T05:30:00Z")).toContain("/workspace/audit/audit%2F9?q=release&project=atlas");
  const api=new URL(auditApiUrl(f,{cursor:"older",limit:10}),"http://test.local");
  expect(api.searchParams.get("q")).toBe("release");expect(api.searchParams.get("cursor")).toBe("older");
  expect(parseAuditFilters(new URLSearchParams("actor=missing&result=n/a")).actor).toBe("");
 });
});
