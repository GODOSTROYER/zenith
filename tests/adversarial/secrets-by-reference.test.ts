/**
 * Threat class: naming another tenant's secret instead of stealing it.
 *
 * Attacker model: the author of workspace B's manifest, who knows the exact reference or ARN of a secret that belongs
 * to workspace A (or to another project or environment) and writes it into B's own environment variables.
 *
 * The vault is the real file store with real encryption. No provider is contacted: the delivery step is given a runtime
 * that fails the test on any access, so "refused" means refused before a lease, a session or a decryption.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecContext } from "@/lib/execution/context";
import { compileGraph } from "@/lib/execution/compile";
import { syncEnvironmentSecrets } from "@/lib/execution/secrets";
import type { Runtime } from "@/lib/execution/runtime";
import type { ProviderConnection } from "@/lib/credentials/types";
import { findDriver } from "@/lib/drivers/types";
import { registerAwsDrivers } from "@/lib/providers/aws/drivers";
import { expandManifest, upgradeManifest, type ResourceGraph } from "@/lib/resources";
import { putSecretAsync } from "@/lib/secrets";
import { createConnectionSecretSink, createSecretResolver } from "@/lib/secrets/resolver";
import { manifest, svc } from "../resources/_fixtures";

const CANARY = "SECRET-VALUE-canary-of-workspace-a";
const A = { workspaceId: "ws-a", projectId: "proj-a", environmentId: "env-a", resourceAddresses: ["postgres/db"] };
const B = { workspaceId: "ws-b", projectId: "proj-b", environmentId: "env-b", resourceAddresses: ["postgres/db"] };
const STORED = "vault:proj-a/svc-a/API_KEY", SHARED = "vault:LEGACY_KEY", GENERATED = "vault:generated/env-a/postgres/db/password";
const REFS = [STORED, SHARED, GENERATED];

let dir: string;
beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "zenith-adv-secret-ref-"));
  vi.stubEnv("ZENITH_DATA", dir);
  vi.stubEnv("ZENITH_SECRET_KEY", randomBytes(32).toString("base64"));
  vi.stubEnv("ZENITH_STORE", "file");
  for (const ref of REFS) await putSecretAsync(A.workspaceId, ref, CANARY, "owner");
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

/** What a resolver gives back: a value, nothing, or a refusal. */
const read = (scope: typeof A, ref: string) => createSecretResolver(scope)(ref).then((v) => v ?? "nothing", (e: { reason?: string }) => `refused: ${e.reason}`);

describe("the vault", () => {
  it.each(REFS)("positive control: workspace A reads %s", async (ref) => { expect(await read(A, ref)).toBe(CANARY); });

  it.each(REFS)("workspace B naming %s never gets A's value", async (ref) => { expect(["nothing", "refused: denied"]).toContain(await read(B, ref)); });

  it.each(REFS)("workspace B claiming A's project and environment ids still reads only its own store for %s", async (ref) => {
    const got = await read({ ...A, workspaceId: B.workspaceId }, ref);
    expect(got).not.toBe(CANARY);
    // a generated password is created for B's own store; everything else is absent
    if (ref !== GENERATED) expect(got).toBe("nothing");
    expect(await read(A, ref)).toBe(CANARY);
  });

  it("another project or environment of the same workspace is refused too", async () => {
    expect(await read({ ...A, projectId: "proj-other" }, STORED)).toBe("refused: denied");
    expect(await read({ ...A, environmentId: "env-other" }, GENERATED)).toBe("refused: denied");
    expect(await read({ ...A, resourceAddresses: ["postgres/other"] }, GENERATED)).toBe("refused: denied");
  });

  it("a sealed record copied into B's store does not open there", async () => {
    const file = path.join(dir, "secrets.json");
    const { FileSecretsAsync } = await import("@/lib/secrets/file-backend");
    const stolen = await FileSecretsAsync.get(A.workspaceId, SHARED);
    await FileSecretsAsync.put(B.workspaceId, stolen!);
    expect(await read(B, SHARED)).toBe("refused: unreachable");
    expect(readFileSync(file, "utf8")).not.toContain(CANARY);
  });

  it("B cannot write a connection string under A's generated reference", async () => {
    await expect(createConnectionSecretSink(B).put("vault:generated/env-a/postgres/db/connection-uri", "postgres://b")).rejects.toMatchObject({ reason: "denied" });
  });
});

function graphNaming(secretRef: string): ResourceGraph {
  return expandManifest(upgradeManifest(manifest({ services: [svc({ id: "web", name: "web", kind: "web", port: 3000, env: [{ key: "BORROWED", secretRef }] })] }), { provider: "aws", region: "eu-west-1" }),
    { id: B.environmentId, name: "production", class: "production", provider: "aws", region: "eu-west-1", baseDomain: "b.example" });
}

describe("delivery to the customer's cloud", () => {
  const touched: string[] = [];
  const runtime = new Proxy({}, { get: (_t, key) => { if (key !== "evidence" && key !== "log") touched.push(String(key)); return key === "evidence" || key === "log" ? async () => undefined : () => { throw new Error(`runtime.${String(key)} was used`); }; } }) as Runtime;
  const connection = (workspaceId: string) => ({ id: "conn-b", workspaceId, status: "verified", config: { provider: "aws", mode: "oidc", accountId: "222222222222" } }) as unknown as ProviderConnection;
  const context = { workspaceId: B.workspaceId, environmentId: B.environmentId, scope: {}, op: { id: "op-b" }, product: { project: { id: B.projectId }, environment: { provider: "aws" } } } as unknown as ExecContext;
  const deliver = (graph: ResourceGraph, conn = connection(B.workspaceId)) => syncEnvironmentSecrets(runtime, context, graph, conn, { scope: "s", fenceToken: 1 } as never, new AbortController().signal);
  beforeEach(() => { touched.length = 0; });

  it.each([STORED, GENERATED])("refuses a manifest that names %s before touching a lease, a session or the vault", async (ref) => {
    await expect(deliver(graphNaming(ref))).rejects.toThrow(/Secret sync failed \(denied\): 0\/1 completed; workloads were not rolled/);
    expect(touched).toEqual([]);
  });

  it("refuses another workspace's connection", async () => {
    await expect(deliver(graphNaming("vault:proj-b/svc-b/KEY"), connection(A.workspaceId))).rejects.toThrow(/\(denied\)/);
    expect(touched).toEqual([]);
  });

  it("control: B's own reference passes the same checks and goes on to take the lease", async () => {
    await expect(deliver(graphNaming("vault:proj-b/svc-b/KEY"))).rejects.toThrow();
    expect(touched).not.toEqual([]);
  });
});

describe("a provider secret named by ARN", () => {
  const compile = (ref: string) => { registerAwsDrivers(); return compileGraph({ graph: graphNaming(ref), environmentId: B.environmentId, region: "eu-west-1", tags: {}, drivers: findDriver }); };

  it.each([
    ["arn:aws:secretsmanager:eu-west-1:111111111111:secret:zenith/env-a/api-key-AbCdEf", /has no OpenTofu address/],
    ["zenith/env-a/api-key", /is not an exact secretsmanager ARN/],
    ["arn:aws:secretsmanager:eu-west-1:111111111111:secret:zenith/*", /is not an exact secretsmanager ARN/],
  ])("%s does not compile into a task that can read it", (ref, reason) => {
    expect(() => compile(ref)).toThrow(reason);
  });

  it("control: a vault reference compiles", () => { expect(compile("vault:proj-b/svc-b/KEY").fragments.size).toBeGreaterThan(0); });
});
