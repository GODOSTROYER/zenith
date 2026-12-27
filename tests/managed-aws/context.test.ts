/** `resolveConnection`: a managed AWS environment uses its own binding or nothing. */
import { describe, expect, it, vi } from "vitest";
import { resolveConnection } from "@/lib/execution/context";
import { createManagedAwsPort, type ManagedAwsPort } from "@/lib/managed-aws/port";
import { matchManagedTarget, reviewedTargetOf } from "@/lib/managed-aws/target";
import { A, bindingFor, ready, REGION, WORKLOAD } from "./_support/config";

const customer = { id: "conn_1", workspaceId: A.workspaceId, status: "verified", config: { provider: "aws", region: REGION, accountId: "333333333333" } };
function setup(over: { connectionId?: string; provider?: string; region?: string; reviewed?: unknown; capability?: string; port?: ManagedAwsPort | null; state?: "active" | "draining" | "released"; bound?: boolean } = {}) {
  const resolve = vi.fn(async () => customer);
  const port: ManagedAwsPort = {
    match: async i => matchManagedTarget({ config: ready(), binding: bindingFor(A, { state: over.state ?? "active" }), ...i }),
    bound: async () => over.bound ?? true,
  };
  const environment = { id: A.environmentId, provider: over.provider ?? "aws", region: over.region ?? REGION, connectionId: over.connectionId ?? `zenith-managed-aws:${A.environmentId}` };
  const rt = { d: { connections: { resolve }, ...(over.port === null ? {} : { managedAws: over.port ?? port }) } };
  const ec = { workspaceId: A.workspaceId, product: { environment, project: { id: A.projectId } }, op: { id: "op_1", capability: over.capability ?? "deployment.deploy", proposal: { input: "reviewed" in over ? { awsTarget: over.reviewed } : { awsTarget: reviewedTargetOf(bindingFor(A)) } } } };
  return { resolve, run: () => resolveConnection(rt as never, ec as never) };
}

describe("managed AWS connection", () => {
  it("is the operator's account, without anything the customer broker could use", async () => {
    const s = setup(), c = await s.run();
    expect(c).toMatchObject({ id: `zenith-managed-aws:${A.environmentId}`, workspaceId: A.workspaceId, status: "verified", config: { provider: "aws", accountId: WORKLOAD, region: REGION } });
    expect(c.config).not.toHaveProperty("externalId");
    expect(c.config).not.toHaveProperty("stateBucket");
    expect(s.resolve).not.toHaveBeenCalled();
  });
  it.each<[string, Parameters<typeof setup>[0]]>([
    ["the worker has no managed account", { port: null }],
    ["no target was reviewed", { reviewed: undefined }],
    ["the reviewed target is older", { reviewed: { ...reviewedTargetOf(bindingFor(A)), bindingVersion: 7 } }],
    ["the reviewed target is a customer account", { reviewed: { kind: "customer" } }],
    ["the binding is draining", { state: "draining" }],
    ["the binding is released", { state: "released", capability: "infrastructure.destroy" }],
    ["the connection names another environment", { connectionId: "zenith-managed-aws:env_other" }],
    ["the provider is the Kubernetes one", { provider: "zenith" }],
    ["the region differs", { region: "us-east-1" }],
    ["the environment is bound but names a customer connection", { connectionId: "conn_1" }],
    ["the environment is bound but names managed Kubernetes", { connectionId: "zenith-managed", provider: "zenith" }],
    ["the mode is off", { port: createManagedAwsPort({ db: async () => { throw new Error("no database read is needed"); }, config: () => ({ state: "off" }) }) }],
  ])("refuses, without trying a customer connection, when %s", async (_n, over) => {
    const s = setup(over);
    await expect(s.run()).rejects.toThrow();
    expect(s.resolve).not.toHaveBeenCalled();
  });
  it("lets a draining environment be destroyed", async () => { await expect(setup({ state: "draining", capability: "infrastructure.destroy" }).run()).resolves.toMatchObject({ config: { accountId: WORKLOAD } }); });
  it("leaves customer environments alone", async () => {
    for (const over of [{ connectionId: "conn_1", bound: false }, { connectionId: "conn_1", port: null }]) await expect(setup(over).run()).resolves.toMatchObject({ id: "conn_1" });
  });
});
