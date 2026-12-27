import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import type { AnyManifest, Manifest, Project, Resource, Service } from "@/lib/domain/types";
import { betaCeilingBlock, betaCeilingEditBlock, betaCeilingExcess } from "@/lib/env-lifetime/ceilings";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-ceilings-", { fast: true });
process.env.ZENITH_STORE = "file";
const { runAction } = await import("@/lib/actions/core");
const { db, q, resetDb } = await import("@/lib/db/store");
await import("@/lib/actions/defs");

const service = (over: Partial<Service> = {}): Service => ({
  id: "web", name: "web", kind: "web", source: { type: "image", image: "example.test/web:1" }, size: "small", replicas: 1, port: 3000, env: [], ownership: "managed", ...over,
});
const resource = (over: Partial<Resource> = {}): Resource => ({ id: "db", name: "database", kind: "postgres", config: {}, size: "small", ownership: "managed", ...over });
const manifest = (over: Partial<Manifest> = {}): Manifest => ({ version: 1, services: [service()], resources: [], routes: [], bindings: [], ...over });
const ctx: ActionContext = { workspaceId: "ws", projectId: "p", actor: { type: "user", id: "admin", name: "Admin" } };
const run = async (id: string, input: unknown) => (await runAction(id, ctx, input, { mode: "execute" })).result!;
const plan = async (id: string, input: unknown) => (await runAction(id, ctx, input, { mode: "plan" })).plan!;
const AT = "2026-12-20T08:00:00.000Z";

beforeEach(() => {
  vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
  resetDb({
    workspaces: [{ id: "ws", name: "W", slug: "w", createdAt: AT }],
    members: [{ id: "admin", workspaceId: "ws", name: "Admin", email: "admin@example.test", role: "admin" }],
    projects: [{ id: "p", workspaceId: "ws", name: "P", slug: "p", origin: { type: "blank" }, workingManifest: manifest(), createdAt: AT } as Project],
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("beta ceilings", () => {
  it("accepts a system at every limit", () => {
    expect(betaCeilingExcess(manifest({
      services: [service({ replicas: 2 }), service({ id: "api", name: "api", replicas: 2, size: "nano" })],
      resources: [resource({ config: { instanceClass: "db.t4g.small", storageGb: 20, version: 16 } }), resource({ id: "cache", name: "cache", kind: "redis", size: "nano" })],
    }))).toEqual([]);
  });
  it.each<[string, Partial<Manifest>, string]>([
    ["size", { services: [service({ size: "standard" })] }, 'size "standard"'],
    ["replicas", { services: [service({ replicas: 3 })] }, "3 replicas"],
    ["total tasks", { services: ["a1", "b1", "c1"].map((name) => service({ id: name, name, replicas: 2 })) }, "6 replicas in total"],
    ["resource count", { resources: ["a1", "b1", "c1"].map((name) => resource({ id: name, name })) }, "3 managed resources"],
    ["database size", { resources: [resource({ size: "performance" })] }, 'size "performance"'],
    ["instance class", { resources: [resource({ config: { instanceClass: "db.r6g.16xlarge" } })] }, "db.r6g.16xlarge"],
    ["instance class spelled another way", { resources: [resource({ config: { node_type: "cache.m7g.large" } })] }, "cache.m7g.large"],
    ["storage", { resources: [resource({ config: { allocatedStorage: 500 } })] }, "500 GB"],
    ["storage as text", { resources: [resource({ config: { storageGb: "500" } })] }, "500 GB"],
    ["resource replicas", { resources: [resource({ config: { readReplicas: 5 } })] }, 'asks for 5'],
  ])("refuses too much %s", (_name, over, message) => expect(betaCeilingBlock(manifest(over), true)).toContain(message));

  it("checks V2 provider settings and native resources", () => {
    const v2 = { ...manifest(), version: 2, providerConfig: { aws: { natGateways: "per_az", multiAz: true, instanceClassOverrides: { database: "db.m6g.large" } } },
      native: [{ id: "cluster", provider: "aws", type: "aws:eks_cluster", config: { instanceTypes: ["t3.small", "m5.24xlarge"], maxSize: 9 } }, { id: "disk", provider: "aws", type: "aws:ebs_volume", config: { sizeGb: 16384 } }] } as unknown as AnyManifest;
    const text = betaCeilingExcess(v2).map((e) => e.message).join("\n");
    for (const part of ["NAT gateway per zone", "Multi-zone", "db.m6g.large", "aws:eks_cluster", "m5.24xlarge", "asks for 9", "16384 GB"]) expect(text).toContain(part);
    expect(text).not.toContain('"t3.small"');
  });

  it("ignores things Zenith does not run, and does nothing outside the beta", () => {
    expect(betaCeilingBlock(manifest({ resources: [resource({ ownership: "referenced", size: "performance" })] }), true)).toBeUndefined();
    expect(betaCeilingBlock(manifest({ services: [service({ replicas: 10 })] }), false)).toBeUndefined();
  });

  it("lets an oversized draft shrink but never grow; admission still refuses it", () => {
    const at = (replicas: number) => manifest({ services: [service({ replicas })] });
    expect(betaCeilingEditBlock(at(8), at(5), true)).toBeUndefined();
    expect(betaCeilingEditBlock(at(5), at(8), true)).toContain("8 replicas");
    expect(betaCeilingBlock(at(5), true)).toContain("5 replicas");
  });
});

describe("draft edits on the server", () => {
  it("refuses an edit above a ceiling in the plan and on execute, and writes nothing", async () => {
    const input = { serviceId: "web", replicas: 3 };
    expect((await plan("system.updateService", input)).blocked).toContain("3 replicas");
    expect((await run("system.updateService", input)).error).toContain("3 replicas");
    expect(q.project("p")!.workingManifest.services[0].replicas).toBe(1);
    expect(await run("system.updateService", { serviceId: "web", replicas: 2 })).toMatchObject({ ok: true });
  });
  it("refuses it through a whole-manifest save and through a new project too", async () => {
    const large = manifest({ services: [service({ size: "performance" })] });
    expect((await plan("project.updateManifest", { manifest: large })).blocked).toContain('size "performance"');
    expect((await run("project.updateManifest", { manifest: large })).ok).toBe(false);
    expect(q.project("p")!.workingManifest.services[0].size).toBe("small");
    const compose = "services:\n" + ["a", "b", "c", "d", "e"].map((n) => `  svc-${n}:\n    image: example.test/${n}:1\n`).join("");
    const created = (await runAction("project.importCompose", { ...ctx, projectId: undefined }, { composeYaml: compose, name: "Big" }, { mode: "execute" })).result!;
    expect(created.ok).toBe(false);
    expect(created.error).toContain("5 replicas in total");
    expect(db().projects).toHaveLength(1);
  });
});
