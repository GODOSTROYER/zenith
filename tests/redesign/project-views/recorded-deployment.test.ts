import { describe, expect, it } from "vitest";
import type { Deployment } from "@/lib/domain/types";
import { recordedReleaseRow } from "@/lib/view/recorded-deployment";

const scope = {workspaceId:"ws",projectId:"p",environmentId:"staging",revisionId:"r2"};
const dep = {id:"accepted",projectId:"p",environmentId:"staging",revisionId:"r2",status:"succeeded"} as Deployment;
const reply = {scope, deployments:[dep]};
describe("scoped historical release selection", () => {
  it("uses only a successful row matching the complete current scope", () => {
    expect(recordedReleaseRow(scope, reply)).toBe(dep);
    expect(recordedReleaseRow(undefined, reply)).toBeUndefined();
    expect(recordedReleaseRow(scope, {scope, deployments:[]})).toBeUndefined();
  });
  it.each(["workspaceId","projectId","environmentId","revisionId"])("ignores stale response %s after a scope switch", key=>{
    expect(recordedReleaseRow(scope,{...reply,scope:{...scope,[key]:"changed"}})).toBeUndefined();
  });
  it.each(["projectId","environmentId","revisionId","status"])("rejects mismatched row %s even when envelope matches", key=>{
    expect(recordedReleaseRow(scope,{scope,deployments:[{...dep,[key]:"other"}]})).toBeUndefined();
  });
});
