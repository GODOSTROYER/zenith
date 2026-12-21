import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  bootError: undefined as Error | undefined,
  platformKind: "postgres" as "pglite" | "postgres",
  platformError: undefined as (Error & { code?: string }) | undefined,
  status: { ledgerPresent: true, pending: [] as unknown[], tampered: [] as unknown[] },
  store: "file" as "file" | "postgres",
  dataDir: "",
  bootCalls: 0,
  opened: 0,
}));

vi.mock("@/lib/server/boot", () => ({
  ensureBoot: async () => { state.bootCalls++; if (state.bootError) throw state.bootError; },
}));
vi.mock("@/lib/env", () => ({ env: () => ({ ZENITH_STORE: state.store, ZENITH_DATA: state.dataDir }) }));
vi.mock("@/lib/serverless", () => ({ isServerless: () => false }));
vi.mock("@/lib/controlplane/db", () => ({
  platformDbConfigFromEnv: () => ({ kind: state.platformKind }),
  platformDb: async () => { state.opened++; if (state.platformError) throw state.platformError; return {}; },
  platformSchemaStatus: async () => state.status,
}));

import { GET as healthz, HEAD as healthzHead } from "@/app/api/healthz/route";
import { GET as readyz } from "@/app/api/readyz/route";
import { readiness, type ReadinessDeps } from "@/app/api/readyz/checks";

const SECRET_URL = "postgres://zenith:hunter2-very-secret@db.internal.example:5432/platform";

describe("GET /api/healthz (liveness)", () => {
  it("answers 200 {status:ok} without booting or touching any store", async () => {
    const res = healthz();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "ok" });
    expect(healthzHead().status).toBe(200);
    expect(state.bootCalls).toBe(0);
    expect(state.opened).toBe(0);
  });
  it("is force-dynamic so the build never prerenders a stale answer", async () => {
    expect((await import("@/app/api/healthz/route")).dynamic).toBe("force-dynamic");
    expect((await import("@/app/api/readyz/route")).dynamic).toBe("force-dynamic");
  });
});

describe("GET /api/readyz (readiness)", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "zenith-readyz-"));
    Object.assign(state, { bootError: undefined, platformKind: "postgres", platformError: undefined, store: "file", dataDir: dir, bootCalls: 0, opened: 0 });
    state.status = { ledgerPresent: true, pending: [], tampered: [] };
  });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it("is ready when boot succeeded, the platform schema is current and the data dir is writable", async () => {
    const res = await readyz();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      status: "ready",
      checks: {
        boot: { state: "ok", code: "ok" },
        platform: { state: "ok", code: "schema_current" },
        store: { state: "ok", code: "file_store_writable" },
      },
    });
  });

  it("is not ready (503) while platform migrations are pending, and says which check", async () => {
    state.status = { ledgerPresent: true, pending: [{ version: 99 }], tampered: [] };
    const res = await readyz();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: "not_ready", reason: "platform:schema_behind" });
  });

  it("reports a missing ledger and a tampered ledger distinctly", async () => {
    state.status = { ledgerPresent: false, pending: [], tampered: [] };
    expect(await (await readyz()).json()).toMatchObject({ reason: "platform:schema_missing" });
    state.status = { ledgerPresent: true, pending: [], tampered: [{ version: 1 }] };
    expect(await (await readyz()).json()).toMatchObject({ reason: "platform:schema_tampered" });
  });

  it("never echoes a database error message (which can carry the connection string)", async () => {
    state.platformError = Object.assign(new Error(`connect ECONNREFUSED ${SECRET_URL}`), { code: "db_error" });
    const res = await readyz();
    const text = await res.text();
    expect(res.status).toBe(503);
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("db.internal.example");
    expect(JSON.parse(text)).toMatchObject({ reason: "platform:platform_unreachable" });
  });

  it("maps the store's own schema refusal to its code", async () => {
    state.platformError = Object.assign(new Error("behind"), { code: "schema_behind" });
    expect(await (await readyz()).json()).toMatchObject({ reason: "platform:schema_behind" });
  });

  it("does not open the local PGlite store from a probe", async () => {
    state.platformKind = "pglite";
    const res = await readyz();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ checks: { platform: { state: "skipped", code: "pglite_not_probed" } } });
    expect(state.opened).toBe(0);
  });

  it("fails on a failed boot without leaking the boot error", async () => {
    state.bootError = new Error(`SUPABASE_DB_URL=${SECRET_URL} is wrong`);
    const res = await readyz();
    const text = await res.text();
    expect(res.status).toBe(503);
    expect(text).not.toContain("hunter2");
    expect(JSON.parse(text)).toMatchObject({ reason: "boot:boot_failed" });
  });

  it("fails when the file store's data directory is not writable", async () => {
    state.dataDir = path.join(dir, "does-not-exist");
    const res = await readyz();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ reason: "store:file_store_not_writable" });
  });
});

describe("readiness checks (injected)", () => {
  const base = (over: Partial<ReadinessDeps> = {}): ReadinessDeps => ({
    boot: async () => {},
    storeKind: () => "postgres",
    postgresStoreConfigured: () => false,
    dataDir: () => "/nonexistent",
    serverless: () => false,
    platformKind: () => "postgres",
    platformStatus: async () => ({ ledgerPresent: true, pending: [], tampered: [] }),
    writable: async () => {},
    timeoutMs: 50,
    ...over,
  });

  it("requires the PostgREST settings for the postgres product store, without reading rows", async () => {
    expect((await readiness(base())).reason).toBe("store:postgres_store_unconfigured");
    const r = await readiness(base({ postgresStoreConfigured: () => true }));
    expect(r.ready).toBe(true);
    expect(r.checks.store).toEqual({ state: "ok", code: "postgres_configured" });
  });

  it("refuses the file store on a serverless instance (per-instance /tmp is not durable)", async () => {
    const r = await readiness(base({ storeKind: () => "file", serverless: () => true }));
    expect(r.reason).toBe("store:file_store_on_serverless");
  });

  it("bounds a hung dependency with a timeout instead of hanging the probe", async () => {
    const never = () => new Promise<never>(() => {});
    const r = await readiness(base({ boot: never, platformStatus: never, postgresStoreConfigured: () => true }));
    expect(r.checks.boot).toEqual({ state: "failed", code: "boot_timeout" });
    expect(r.checks.platform).toEqual({ state: "failed", code: "platform_timeout" });
  });

  it("reports invalid configuration as a fixed code", async () => {
    const r = await readiness(base({ platformKind: () => { throw new Error(SECRET_URL); }, storeKind: () => { throw new Error(SECRET_URL); } }));
    expect(r.checks.platform.code).toBe("platform_config_invalid");
    expect(r.checks.store.code).toBe("store_config_invalid");
    expect(JSON.stringify(r)).not.toContain("hunter2");
  });
});
