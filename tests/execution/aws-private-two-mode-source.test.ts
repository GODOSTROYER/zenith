/** Offline contract rehearsal: one private source, two different ownership scopes.
 * The GitHub transport is synthetic. No cloud SDK, AWS role, queue consumer, or release is used.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type AwsBetaScope, type AwsBetaTarget, validateAwsBetaTarget } from "@/lib/beta/aws-target";
import { privateWorkflowBlock } from "@/lib/bridge/guided-beta-admission";
import { openPlatformDb, type PlatformDbHandle } from "@/lib/controlplane/db";
import { operations } from "@/lib/controlplane/db/repos";
import { assertDispatchAdmitted } from "@/lib/ops/admission";
import { opsLimitsFromEnv } from "@/lib/ops/config";
import { buildRuntime, setOpsRuntimeForTests } from "@/lib/ops/runtime";
import { putTenantQuota } from "@/lib/ops/store";
import { createGithubContextVerifier, createGithubSourceInspector } from "@/lib/sources/github/inspect";
import { gzip, writeTar } from "../_support/tar";
import { seedApprovedOperation } from "../controlplane/_support/harness";
import { api, INSTALL_TOKEN, json, keys } from "../sources/fixtures";

const sha = "a".repeat(40);
const policy = {
  region: "ap-south-1" as const, controlPlaneAccountId: "111111111111",
  managedWorkloadAccountId: "222222222222", managedTargetId: "managed-sandbox",
};
const archive = gzip(writeTar([
  { path: "portfolio/Dockerfile", bytes: Buffer.from("FROM scratch\nCOPY index.html /site/\n") },
  { path: "portfolio/index.html", bytes: Buffer.from("<title>Fixture portfolio</title>") },
]));

function lane(workspaceId: string, kind: AwsBetaTarget["kind"]) {
  const scope: AwsBetaScope = { workspaceId, projectId: "portfolio", environmentId: "preview" };
  const common = { ...scope, region: policy.region, bindingVersion: 1 };
  const target: AwsBetaTarget = kind === "zenith-managed"
    ? { ...common, kind, accountId: policy.managedWorkloadAccountId, managedTargetId: policy.managedTargetId }
    : { ...common, kind, accountId: "333333333333", connectionId: "customer-sandbox" };
  return { scope, target };
}

let db: PlatformDbHandle;
let material: Awaited<ReturnType<typeof keys>>;
beforeAll(async () => {
  db = await openPlatformDb({ kind: "pglite", migrate: true }); // never open a configured remote database
  // Fixture-only directory: the product target matcher expects a current binding read independently
  // of the review. The real stored binding resolver is still a hosted release requirement.
  await db.query("create temporary table fixture_aws_bindings (ws text primary key, state text not null, target jsonb not null)");
  material = await keys();
});
beforeEach(() => {
  // A future refactor that attempts un-injected HTTP must fail even if credentials exist in the shell.
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Live fetch is forbidden in the AWS mode fixture"); }));
});
afterAll(async () => { await db?.close(); await material?.close(); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); setOpsRuntimeForTests(undefined); });

async function provisionTargetFixture(scope: AwsBetaScope, owner: AwsBetaTarget["kind"]) {
  // Accept only tenancy and ownership, never the review candidate.
  const installed = owner === "zenith-managed"
    ? { kind: owner, accountId: "222222222222", managedTargetId: "managed-sandbox" }
    : { kind: owner, accountId: "333333333333", connectionId: "customer-sandbox" };
  await db.query("insert into fixture_aws_bindings(ws,state,target) values($1,'active',$2::jsonb)",
    [scope.workspaceId, JSON.stringify({ ...scope, ...installed, region: policy.region, bindingVersion: 1 })]);
}

async function currentBinding(scope: AwsBetaScope) {
  const [row] = await db.query<{ state: string; target: AwsBetaTarget }>(
    "select state,target from fixture_aws_bindings where ws=$1", [scope.workspaceId]);
  return row;
}

async function bind(workspaceId: string) {
  const id = workspaceId + "-source";
  await db.query(`insert into platform.github_source_bindings
    (workspace_id,binding_id,app_id,installation_id,repository_id,owner,repo,version,bound_by)
    values ($1,$2,'42',7,99,'acme','app',1,'fixture-owner')`, [workspaceId, id]);
  return id;
}

function privateRepository() {
  const mockApp = api();
  const transport = vi.fn<typeof fetch>(async (url, init) => {
    if (["main", sha].some(ref => String(url) === `https://api.github.com/repos/acme/app/commits/${ref}`)) return new Response(sha);
    if (String(url) === `https://codeload.github.com/acme/app/tar.gz/${sha}`) return new Response(new Uint8Array(archive));
    if (String(url) === `https://api.github.com/repos/acme/app/git/trees/${sha}`) {
      return json({ truncated: false, tree: [{ path: "Dockerfile", type: "blob", mode: "100644", sha: "d".repeat(40) }] });
    }
    return mockApp(url, init); // throws for any unmodelled request; never delegates to real HTTP
  });
  const deps = {
    db: async () => db, fetchImpl: transport,
    env: { ZENITH_GITHUB_APP_ID: "42", ZENITH_GITHUB_APP_PRIVATE_KEY_FILE: material.config.privateKeyFile },
  };
  const inspect = createGithubSourceInspector(deps);
  return {
    transport, verifyContext: createGithubContextVerifier(deps),
    inspect: (workspaceId: string) => inspect({ workspaceId, owner: "acme", repo: "app", ref: "main", accessKind: "installed" }),
  };
}

describe("same private repo across AWS ownership modes (no provider effects)", () => {
  it("pins the identical source twice, with independent grants and distinct allowed targets", async () => {
    const managed = lane("source-managed", "zenith-managed"), customer = lane("source-customer", "customer-owned");
    const github = privateRepository();
    const proofs = [];
    await provisionTargetFixture(managed.scope, "zenith-managed");
    await provisionTargetFixture(customer.scope, "customer-owned");
    for (const entry of [managed, customer]) {
      const bindingId = await bind(entry.scope.workspaceId);
      const proof = await github.inspect(entry.scope.workspaceId);
      expect(proof).toMatchObject({
        repositoryId: 99, bindingId, bindingVersion: 1, viaBinding: true, commitSha: sha, execution: "static_only",
        buildSource: { repo: "acme/app", ref: sha, contextDir: "", dockerfile: "Dockerfile" },
      });
      expect(proof.buildSource?.contextDigest).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(proof)).not.toContain(INSTALL_TOKEN);
      proofs.push(proof);
      expect(validateAwsBetaTarget({ policy, scope: entry.scope, reviewed: entry.target, binding: await currentBinding(entry.scope) }))
        .toEqual({ ok: true, target: entry.target });
      const other = entry === managed ? customer : managed;
      expect(validateAwsBetaTarget({ policy, scope: entry.scope, reviewed: entry.target, binding: await currentBinding(other.scope) }))
        .toEqual({ ok: false, reason: "scope_mismatch" });
      expect(validateAwsBetaTarget({ policy, scope: entry.scope, reviewed: entry.target, binding: { state: "active", target: { ...other.target, ...entry.scope } } }))
        .toEqual({ ok: false, reason: "binding_mismatch" }); // even under matching scope
    }
    expect(proofs[0].buildSource).toEqual(proofs[1].buildSource);
    expect(proofs[0].bindingId).not.toBe(proofs[1].bindingId);
    const minted = github.transport.mock.calls.filter(([url]) => String(url).endsWith("/access_tokens"));
    expect(minted.map(([, init]) => JSON.parse(String(init?.body)))).toEqual(Array.from({ length: 2 }, () => ({
      repository_ids: [99], permissions: { contents: "read" },
    })));
    const archives = github.transport.mock.calls.filter(([url]) => String(url).startsWith("https://codeload.github.com/"));
    expect(archives).toHaveLength(2);
    for (const [, init] of archives) expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${INSTALL_TOKEN}`);
  });

  it.each(["zenith-managed", "customer-owned"] as const)("rejects revoked or absent %s grants before HTTP; the other workspace retains its own", async kind => {
    const current = lane("revoke-" + kind, kind);
    const neighbor = lane("neighbor-" + kind, kind === "customer-owned" ? "zenith-managed" : "customer-owned");
    await bind(current.scope.workspaceId); await bind(neighbor.scope.workspaceId);
    const github = privateRepository();
    const previous = await github.inspect(current.scope.workspaceId);
    if (!previous.buildSource) throw new Error("Missing source proof for the synthetic Dockerfile");
    const { repo, ref, ...paths } = previous.buildSource;
    const approvedSource = { workspaceId: current.scope.workspaceId, repository: repo, commitSha: ref, ...paths };
    expect(await github.verifyContext(approvedSource)).toBe(true);
    expect(await github.verifyContext({ ...approvedSource, contextDigest: "0".repeat(64) })).toBe(false);
    await db.query("update platform.github_source_bindings set revoked_at=now(),version=version+1 where workspace_id=$1", [current.scope.workspaceId]);
    github.transport.mockClear();
    expect(await github.verifyContext(approvedSource)).toBe(false);
    for (const ws of [current.scope.workspaceId, "no-source-grant"]) {
      await expect(github.inspect(ws)).rejects.toThrow("could not be confirmed");
      expect(github.transport).not.toHaveBeenCalled();
    }
    expect((await github.inspect(neighbor.scope.workspaceId)).buildSource).toEqual(previous.buildSource);
    await provisionTargetFixture(current.scope, kind);
    await db.query("update fixture_aws_bindings set state='revoked' where ws=$1", [current.scope.workspaceId]);
    expect(validateAwsBetaTarget({ policy, scope: current.scope, reviewed: current.target, binding: await currentBinding(current.scope) }))
      .toEqual({ ok: false, reason: "binding_unavailable" });
  });

  it.each(["zenith-managed", "customer-owned"] as const)("enforces a per-workspace capacity refusal for %s without starting either workload", async kind => {
    vi.stubEnv("ZENITH_PLATFORM_DB", "pglite");
    vi.stubEnv("ZENITH_BILLING", "disabled");
    vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
    const current = lane("quota-" + kind, kind), otherId = "quota-neighbor-" + kind;
    await provisionTargetFixture(current.scope, kind);
    await putTenantQuota(db, { workspaceId: current.scope.workspaceId, actor: "fixture-operator", maxActiveOperations: 1 });
    setOpsRuntimeForTests(buildRuntime(opsLimitsFromEnv({ ZENITH_OPS_MAX_ACTIVE_OPERATIONS: "5" }), async () => db));
    const { operation } = await seedApprovedOperation(db, current.scope.workspaceId);
    await operations.claimForExecution(db, {
      workspaceId: current.scope.workspaceId, id: operation.id, expectedDigest: operation.proposalDigest, holder: "fixture", leaseMs: 45_000,
    });
    expect(validateAwsBetaTarget({ policy, scope: current.scope, reviewed: current.target, binding: await currentBinding(current.scope) }).ok).toBe(true);
    await expect(assertDispatchAdmitted({ workspaceId: current.scope.workspaceId, kind: "deploy" }))
      .rejects.toMatchObject({ code: "concurrency_exceeded", status: 429, layer: "dispatch" });
    await expect(assertDispatchAdmitted({ workspaceId: otherId, kind: "deploy" })).resolves.toBeUndefined();
    await operations.transition(db, { workspaceId: current.scope.workspaceId, id: operation.id, from: ["running"], to: "cancelled" });
    await expect(assertDispatchAdmitted({ workspaceId: current.scope.workspaceId, kind: "deploy" })).resolves.toBeUndefined();
    // Passing admission is not a deployment reservation, cloud dispatch, or a claim to a reachable URL.
    expect(privateWorkflowBlock()).toMatch(/AWS apply is not enabled/);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
