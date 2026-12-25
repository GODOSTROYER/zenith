/** MCP execution under the cloud-dispatch hold: refused before the claim, so no approval is consumed and nothing starts. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CloudDispatchHeldError } from "@/lib/beta/profile";
import { approve, argsFor, ids, makeHarness, proposeDeploy, requireApproval, target } from "./support";

const tool = "zenith_execute_approved_operation" as const;
beforeEach(async () => { (await import("@/lib/ops/runtime")).setOpsRuntimeForTests(undefined); vi.stubEnv("ZENITH_BETA_PROFILE", undefined); vi.stubEnv("ZENITH_CLOUD_DISPATCH", undefined); });
afterEach(() => vi.unstubAllEnvs());

it.each([["aws-private", undefined, "held"], [undefined, "off", "held"], ["aws-private", "on", "unreserved"]])("profile %s, dispatch %s: an approved deploy is refused unclaimed (%s)", async (beta, dispatch, reason) => {
  const h = await makeHarness(() => requireApproval()); const p = await proposeDeploy(h); await approve(h, p.id, p.digest);
  vi.stubEnv("ZENITH_BETA_PROFILE", beta); vi.stubEnv("ZENITH_CLOUD_DISPATCH", dispatch);
  const result = await h.invoke(tool, argsFor(tool, p.id, p.digest));
  expect(result.error).toMatchObject({ code: "cloud_dispatch_held", retryable: false });
  expect(JSON.stringify(result)).toContain(JSON.stringify({ operationStatus: "approved", reason }));
  expect(h.beginExecution).not.toHaveBeenCalled(); expect(h.workflowIntents.size).toBe(0); expect(h.starts.deploy).toHaveLength(0);
  expect((await h.store.listApprovals(ids.ws, p.id))[0].consumedAt).toBeUndefined();
  // Lifting the hold restores the previous behaviour with the same approval.
  vi.stubEnv("ZENITH_BETA_PROFILE", undefined); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
  expect((await h.invoke(tool, argsFor(tool, p.id, p.digest))).ok).toBe(true);
  expect(h.starts.deploy).toHaveLength(1);
});
it("holds a day-two write but not a health read", async () => {
  const h = await makeHarness(); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off");
  const propose = (capability: "service.restart" | "system.metrics") => h.broker.propose({ capability, scope: { ...target, resourceId: ids.service }, input: {} }, h.principal.principal);
  const write = (await propose("service.restart")).operation, read = (await propose("system.metrics")).operation;
  expect((await h.invoke(tool, argsFor(tool, write.id, write.proposalDigest))).error?.code).toBe("cloud_dispatch_held");
  expect(h.beginExecution).not.toHaveBeenCalled(); expect(h.starts.dayTwo).toHaveLength(0);
  expect((await h.invoke(tool, argsFor(tool, read.id, read.proposalDigest))).ok).toBe(true);
  expect(h.starts.dayTwo).toHaveLength(1);
});
it("still reads back a start retained before the hold", async () => {
  const h = await makeHarness(); const p = await proposeDeploy(h), args = argsFor(tool, p.id, p.digest);
  const first = await h.invoke(tool, args);
  vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
  const second = await h.invoke(tool, args);
  expect(second.ok).toBe(true); expect(second.data).toMatchObject({ startedNow: false, workflow: first.data.workflow });
  expect(h.starts.deploy).toHaveLength(1); expect(h.beginExecution).toHaveBeenCalledTimes(1);
});
it("reports a hold met at the start itself as held, not as an unconfirmed start", async () => {
  const h = await makeHarness(); const p = await proposeDeploy(h);
  h.ports.workflows.startDeploy = vi.fn(async () => { throw new CloudDispatchHeldError({ reason: "held", message: "Held." }); });
  const result = await h.invoke(tool, argsFor(tool, p.id, p.digest));
  expect(result.error).toMatchObject({ code: "cloud_dispatch_held", message: "Held." });
  expect(JSON.stringify(result)).toContain(JSON.stringify({ operationStatus: "running", reason: "held" }));
});
