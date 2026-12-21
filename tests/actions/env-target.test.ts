/**
 * D3 environment target and management mode, through the real action
 * registry. The cost a person confirms in env.setTarget must be the cost
 * deploy.plan then shows for that environment.
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import type { Manifest } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-env-target-", { fast: true });
const { runAction } = await import("@/lib/actions/core");
const { db, resetDb, q } = await import("@/lib/db/store");
await import("@/lib/actions/defs");
const { estimateManifestCost } = await import("@/lib/cost/estimate");

const now = new Date().toISOString();
const manifest: Manifest = {
  version: 1,
  services: [{ id: "web", name: "web", kind: "web", source: { type: "image", image: "alpine:3" }, size: "standard", replicas: 2, env: [], ownership: "managed" }],
  resources: [{ id: "db", name: "db", kind: "postgres", config: {}, size: "standard", ownership: "managed" }],
  routes: [{ id: "rt", host: "app.example.test", pathPrefix: "/", tls: true, managedDns: true }],
  bindings: [],
};

function seed(role: "admin" | "editor" = "admin", withAws = false) {
  resetDb({
    workspaces: [{ id: "ws", name: "W", slug: "w", createdAt: now }],
    members: [{ id: "you", workspaceId: "ws", name: "You", email: "you@example.test", role }],
    projects: [{ id: "p", workspaceId: "ws", name: "Atlas", slug: "atlas", workingManifest: manifest, createdAt: now, origin: { type: "blank" } } as never],
    connections: [
      { id: "c-sb", workspaceId: "ws", provider: "sandbox", label: "Sandbox", region: "local", status: "healthy", grantedPermissions: [], createdAt: now },
      ...(withAws ? [{ id: "c-aws", workspaceId: "ws", provider: "aws" as const, label: "AWS prod", region: "eu-west-1", status: "healthy" as const, grantedPermissions: [], createdAt: now }] : []),
    ],
    environments: [{ id: "e", projectId: "p", name: "staging", class: "staging", connectionId: "c-sb", region: "local", baseDomain: "s.atlas.test", policies: { approvalRequired: false, allowStatefulDeletion: false }, createdAt: now }],
  });
}

const ctx: ActionContext = { workspaceId: "ws", projectId: "p", environmentId: "e", actor: { type: "user", id: "you", name: "You" } };
const run = async (id: string, input: unknown, mode: "plan" | "execute") => runAction(id, ctx, input, { mode });

describe("env.setManagementMode", () => {
  beforeEach(() => seed());
  it("records the explicit mode and explains trade-offs and prerequisites in the plan", async () => {
    expect(q.environment("e")!.managementMode).toBeUndefined();
    const { plan } = await run("env.setManagementMode", { environmentId: "e", mode: "manual" }, "plan");
    expect(plan!.details.join(" ")).toMatch(/OpenTofu/);
    expect(plan!.details.join(" ")).toMatch(/Needs:/);
    const { result } = await run("env.setManagementMode", { environmentId: "e", mode: "manual" }, "execute");
    expect(result!.ok).toBe(true);
    expect(q.environment("e")!.managementMode).toBe("manual");
    const again = await run("env.setManagementMode", { environmentId: "e", mode: "manual" }, "plan");
    expect(again.plan!.blocked).toMatch(/already/);
  });
  it("rejects an unknown mode", async () => {
    const r = await run("env.setManagementMode", { environmentId: "e", mode: "magic" }, "plan");
    expect(r.plan!.blocked).toMatch(/manual/);
    const x = await run("env.setManagementMode", { environmentId: "e", mode: "magic" }, "execute");
    expect(x.result?.ok ?? false).toBe(false);
    expect(q.environment("e")!.managementMode).toBeUndefined();
  });
});

describe("env.setTarget", () => {
  it("re-prices the environment, keeps the sandbox connection when no AWS connection exists, and deploy.plan agrees", async () => {
    seed();
    const expected = estimateManifestCost(manifest, { provider: "aws", region: "eu-west-1", simulated: true }).totalUsd;
    const { plan } = await run("env.setTarget", { environmentId: "e", provider: "aws", region: "eu-west-1", monthlyUsd: expected, managementMode: "zenith_managed" }, "plan");
    expect(plan!.details[0]).toContain(`$${expected.toFixed(2)}`);
    expect(plan!.details[0]).toMatch(/simulated: not billed/);
    expect(plan!.details.join(" ")).toMatch(/No AWS connection is set up yet/);
    const { result } = await run("env.setTarget", { environmentId: "e", provider: "aws", region: "eu-west-1", managementMode: "zenith_managed" }, "execute");
    expect(result!.ok).toBe(true);
    const env = q.environment("e")!;
    expect(env.connectionId).toBe("c-sb");
    expect(env.target).toMatchObject({ provider: "aws", region: "eu-west-1", monthlyUsd: expected });
    expect(env.managementMode).toBe("zenith_managed");
    const deploy = await runAction("deploy.plan", ctx, { environmentId: "e" }, { mode: "plan" });
    const text = deploy.plan!.details.join(" ");
    expect(text).toContain(`Projected monthly cost after this deploy: $${expected.toFixed(2)}`);
    expect(text).toMatch(/simulated: not billed/);
    expect(deploy.plan!.costDeltaUsd).toBeCloseTo(expected, 2);
  });

  it("switches to a usable connection for the chosen provider when the actor is an admin", async () => {
    seed("admin", true);
    const { result } = await run("env.setTarget", { environmentId: "e", provider: "aws", region: "eu-west-1" }, "execute");
    expect(result!.ok).toBe(true);
    expect(q.environment("e")!.connectionId).toBe("c-aws");
    expect(q.environment("e")!.region).toBe("eu-west-1");
  });

  it("does not switch connections for an editor, and says why", async () => {
    seed("editor", true);
    const { plan } = await run("env.setTarget", { environmentId: "e", provider: "aws", region: "eu-west-1" }, "plan");
    expect(plan!.details.join(" ")).toMatch(/only a workspace admin/);
    await run("env.setTarget", { environmentId: "e", provider: "aws", region: "eu-west-1" }, "execute");
    expect(q.environment("e")!.connectionId).toBe("c-sb");
    expect(q.environment("e")!.target?.provider).toBe("aws");
  });

  it("manual mode never switches what executes", async () => {
    seed("admin", true);
    await run("env.setTarget", { environmentId: "e", provider: "aws", region: "eu-west-1", managementMode: "manual" }, "execute");
    expect(q.environment("e")!.connectionId).toBe("c-sb");
    expect(q.environment("e")!.managementMode).toBe("manual");
  });

  it("validates provider and region strings", async () => {
    seed();
    const r = await run("env.setTarget", { environmentId: "e", provider: "Bad Provider!", region: "x" }, "plan");
    expect(r.plan!.blocked).toMatch(/provider/);
    await run("env.setTarget", { environmentId: "e", provider: "Bad Provider!", region: "x" }, "execute");
    expect(db().environments[0].target).toBeUndefined();
  });
});

describe("Manual mode changes the deploy path", () => {
  it("refuses a Zenith deploy to a real cloud but still allows a sandbox rehearsal", async () => {
    seed("admin", true);
    await run("env.setManagementMode", { environmentId: "e", mode: "manual" }, "execute");
    const rehearsal = await runAction("deploy.plan", ctx, { environmentId: "e" }, { mode: "plan" });
    expect(rehearsal.plan!.blocked ?? "").not.toMatch(/Manual mode/);
    db().environments[0].connectionId = "c-aws";
    const real = await runAction("deploy.plan", ctx, { environmentId: "e" }, { mode: "plan" });
    expect(real.plan!.blocked).toMatch(/Manual mode, so Zenith does not deploy it/);
    expect(real.plan!.blocked).toMatch(/OpenTofu workspace/);
  });
});
