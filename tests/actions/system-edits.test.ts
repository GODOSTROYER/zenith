/**
 * Editing shapes that used to have no honest path: clearing a port, an empty
 * rename that silently did nothing, and changing a connection's capability
 * without tearing the connection down first.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-edits-");
const { runAction } = await import("@/lib/actions/core");
const { q, resetDb } = await import("@/lib/db/store");
await import("@/lib/actions/defs");

const ctx: ActionContext = {
  workspaceId: "ws-edits",
  actor: { type: "user", id: "u", name: "Editor" },
};

let projectId = "";
const pctx = () => ({ ...ctx, projectId });
const manifest = () => q.project(projectId)!.workingManifest;
const service = (name: string) => manifest().services.find((s) => s.name === name)!;

const exec = (actionId: string, input: unknown) =>
  runAction(actionId, pctx(), input, { mode: "execute" }).then((r) => r.result!);
const plan = (actionId: string, input: unknown) =>
  runAction(actionId, pctx(), input, { mode: "plan" }).then((r) => r.plan!);

beforeAll(async () => {
  resetDb({
    workspaces: [{ id: "ws-edits", name: "Edits", slug: "edits", createdAt: new Date().toISOString() }],
  });
  const created = await runAction("project.create", ctx, { name: "Atlas" }, { mode: "execute" });
  projectId = (created.result!.data as { projectId: string }).projectId;
  await exec("system.addService", { name: "api", kind: "web", image: "ghcr.io/acme/api:1", port: 8080 });
  await exec("system.addService", { name: "jobs", kind: "worker", image: "ghcr.io/acme/jobs:1", port: 9000 });
  await exec("system.addResource", { name: "main-db", kind: "postgres" });
});

describe("system.updateService", () => {
  it("keeps exactly one reviewed import across retries, protects edits and leaves deployment untouched", async () => {
    const options = { name: "portfolio", kind: "web", repo: "https://github.com/acme/portfolio", ref: "a".repeat(40),
      dockerfile: "Dockerfile", port: 8080, githubImport: { bindingId: "git-a", root: "", branch: "production", proof: { contextDir: "", contextDigest: "1".repeat(64) } } };
    const revision = q.environmentsOf(projectId)[0]?.deployedRevisionId;
    const one = await exec("system.addService", options);
    const two = await exec("system.addService", options);
    expect(one.ok).toBe(true); expect(two.ok).toBe(true);
    expect(two.data).toMatchObject({ ...(one.data as object), alreadyImported: true });
    expect(manifest().services.filter(s => s.name.startsWith("portfolio"))).toHaveLength(1);
    expect(service("portfolio").source).toMatchObject({ ref: options.ref, contextDigest: "1".repeat(64) });
    expect(service("portfolio").port).toBe(8080);
    const conflictingPort = await exec("system.addService", { ...options, port: 3001 });
    expect(conflictingPort.ok).toBe(false);
    expect(conflictingPort.error).toContain("different source or build settings");
    expect(service("portfolio").port).toBe(8080);
    const conflict = await exec("system.addService", { ...options, ref: "b".repeat(40) });
    expect(conflict.ok).toBe(false); expect(conflict.error).toContain("different source or build settings");
    expect(service("portfolio").source).toMatchObject({ ref: options.ref });
    const nameConflict = await exec("system.addService", { ...options, githubImport: { ...options.githubImport, bindingId: "git-b" } });
    expect(nameConflict.ok).toBe(false); expect(nameConflict.error).toContain("different draft item");
    expect(q.environmentsOf(projectId)[0]?.deployedRevisionId).toBe(revision);
  });
  it("clears a port with an explicit null, and leaves it alone when the field is absent", async () => {
    expect(service("jobs").port).toBe(9000);

    // absent ≠ null: an unrelated edit must not wipe the port
    await exec("system.updateService", { serviceId: service("jobs").id, size: "standard" });
    expect(service("jobs").port).toBe(9000);

    const cleared = await exec("system.updateService", { serviceId: service("jobs").id, port: null });
    expect(cleared.ok).toBe(true);
    expect(service("jobs").port).toBeUndefined();
  });

  it("reviews, saves and clears a custom health path without deploying", async () => {
    const serviceId = service("api").id;
    const revision = q.environmentsOf(projectId)[0]?.deployedRevisionId;
    const set = { serviceId, healthPath: " /healthz " };
    expect((await plan("system.updateService", set)).blocked).toBeUndefined();
    expect(service("api").healthPath).toBeUndefined();
    expect((await exec("system.updateService", set)).ok).toBe(true);
    expect(service("api").healthPath).toBe("/healthz");
    expect((await exec("system.updateService", { serviceId })).ok).toBe(true);
    expect(service("api").healthPath).toBe("/healthz");
    const clear = { serviceId, healthPath: null };
    expect((await plan("system.updateService", clear)).warnings.join(" ")).toContain("does not turn off health checks");
    expect(service("api").healthPath).toBe("/healthz");
    expect((await exec("system.updateService", clear)).ok).toBe(true);
    expect(service("api").healthPath).toBeUndefined();
    expect(q.environmentsOf(projectId)[0]?.deployedRevisionId).toBe(revision);
  });

  it.each(["//incorrect.test/health", "/%2fhidden.test/", "/health?token=fake", "/probe#part", "/%255c", "/bad\\name"])(
    "rejects unsafe custom health path %s in both plan and execute", async healthPath => {
      const input = { serviceId: service("api").id, healthPath, size: "nano" };
      const previous = structuredClone(service("api"));
      expect((await plan("system.updateService", input)).blocked).toBeTruthy();
      expect((await exec("system.updateService", input)).ok).toBe(false);
      expect(service("api")).toEqual(previous);
    }
  );

  it.each([
    { buildCommand: "not executed" }, { startCommand: ["not executed"] },
    { autoscale: { min: 1, max: 5, targetCpuPct: 70 } }, { visibility: "private" },
  ])("fails closed on unsupported runtime fields %j", async unsupported => {
    const input = { serviceId: service("api").id, replicas: 2, ...unsupported };
    const previous = structuredClone(service("api"));
    expect((await plan("system.updateService", input)).blocked).toBeTruthy();
    expect((await exec("system.updateService", input)).ok).toBe(false);
    expect(service("api")).toEqual(previous);
  });

  it("warns rather than silently breaking the system when a web port is cleared", async () => {
    const preview = await plan("system.updateService", { serviceId: service("api").id, port: null });
    expect(preview.warnings.join(" ")).toMatch(/must say what it listens on/i);
  });

  it("rejects an empty name instead of accepting it and changing nothing", async () => {
    const before = service("api").name;
    const preview = await plan("system.updateService", { serviceId: service("api").id, name: "" });
    expect(preview.blocked).toBeTruthy();
    expect(preview.blocked).toMatch(/name/i);

    const result = await exec("system.updateService", { serviceId: service("api").id, name: "" });
    expect(result.ok).toBe(false);
    expect(service("api").name).toBe(before);
  });
});

describe("system.bind edits an existing connection in place", () => {
  it("changes the capability without an unbind/bind round trip, and says what moves", async () => {
    await exec("system.bind", { from: "jobs", to: "main-db" });
    const before = manifest().bindings.find((b) => b.from === service("jobs").id)!;
    expect(before.capability).toBe("sql");

    const preview = await plan("system.bind", { from: "jobs", to: "main-db", capability: "cache" });
    expect(preview.warnings.join(" ")).toMatch(/loses the variables sql injected/i);

    const result = await exec("system.bind", { from: "jobs", to: "main-db", capability: "cache" });
    expect(result.ok).toBe(true);
    const after = manifest().bindings.filter((b) => b.from === service("jobs").id);
    expect(after).toHaveLength(1); // edited, not duplicated
    expect(after[0].capability).toBe("cache");
    expect(after[0].id).toBe(before.id); // same edge, same identity
  });

  it("updates only the explanation when only a note is given", async () => {
    const result = await exec("system.bind", { from: "jobs", to: "main-db", note: "jobs writes the outbox" });
    expect(result.ok).toBe(true);
    const edge = manifest().bindings.find((b) => b.from === service("jobs").id)!;
    expect(edge.note).toBe("jobs writes the outbox");
    expect(edge.capability).toBe("cache"); // untouched
  });

  it("still says nothing to change when nothing changed", async () => {
    const preview = await plan("system.bind", { from: "jobs", to: "main-db" });
    expect(preview.summary).toMatch(/already connected/i);
    expect(preview.costDeltaUsd).toBe(0);
  });
});

describe("system.setBindingEnvAlias reviews, applies and clears a draft only", () => {
  it("unifies the displayed key with a reviewed manifest change; never deploys or touches a running provider", async () => {
    await exec("system.bind", { from: "api", to: "main-db" });
    const id = manifest().bindings.find(b=>b.from===service("api").id)!.id;
    const input = { bindingId:id, injected:"MAIN_DB_URL", alias:"DATABASE_URL" };
    const saved = () => manifest().bindings.find(b=>b.id===id)!;
    const env = q.environmentsOf(projectId)[0]!;
    const before = env.deployedRevisionId;
    const preview = await plan("system.setBindingEnvAlias",input);
    expect(preview.blocked).toBeUndefined();
    expect(preview.summary).toContain("DATABASE_URL");
    expect(saved().envAlias).toBeUndefined();

    expect((await exec("system.setBindingEnvAlias",input)).ok).toBe(true);
    expect(saved().envAlias).toBe("DATABASE_URL");
    expect(q.environment(env.id)?.deployedRevisionId).toBe(before);

    const note = await exec("system.bind", { from: "api", to: "main-db", note: "API reads orders." });
    expect(note.ok).toBe(true);
    expect(saved()).toMatchObject({ id, envAlias:"DATABASE_URL", note:"API reads orders." });
    expect((await plan("system.bind", { from:"api",to:"main-db",capability:"cache" })).blocked).toContain("Clear this");

    const blockedEdit = await plan("system.setBindingEnvAlias",{...input,injected:"OUTDATED_URL",alias:"APP_DB_URL"});
    expect(blockedEdit.blocked).toContain("binding changed");
    const manual = await exec("system.setEnvVar",{serviceId:service("api").id,key:"APP_DB_URL",value:"fixture"});
    expect(manual.ok).toBe(true);
    expect((await plan("system.setBindingEnvAlias",{...input,alias:"APP_DB_URL"})).blocked).toContain("already uses that name");
    expect(saved().envAlias).toBe("DATABASE_URL");

    expect((await exec("system.setBindingEnvAlias",{...input,alias:null})).ok).toBe(true);
    expect(saved().envAlias).toBeUndefined();
    expect(q.environment(env.id)?.deployedRevisionId).toBe(before);
  });
});
