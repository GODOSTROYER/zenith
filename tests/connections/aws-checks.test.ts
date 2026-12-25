/** Real PGlite store and the real AWS broker over mocked STS and IAM: what stored check results allow. No AWS account is contacted. */
import { AssumeRoleCommand, GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { mockClient } from "aws-sdk-client-mock";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformDbHandle } from "@/lib/controlplane/db";
import type { AwsConnectionConfig } from "@/lib/credentials/types";
import { tempDataDir } from "../_support/data-dir";
import { bootstrapIam, IAMClient, iamError, serveIam, type IamModel } from "../credentials/aws/iam-model";
import { FAKE_CREDS, FAKE_SECRETS, grant, stsError, trustedSts, type TrustRequest } from "../credentials/helpers";

tempDataDir("zenith-aws-trust-", { fast: true });
const { ctx, seed } = await import("../bridge/support");
const { ensureEngine } = await import("@/lib/engine/engine");
const { q } = await import("@/lib/db/store");
const { runAction } = await import("@/lib/actions/core");
const { openPlatformDb, repos } = await import("@/lib/controlplane/db");
const { setBridgeDepsForTests } = await import("@/lib/bridge/deps");
const { platformCredentialBroker } = await import("@/lib/platform/credentials");
const { AwsCredentialBroker } = await import("@/lib/credentials/aws");
const { loadAwsDeployReadiness } = await import("@/lib/connections/aws-readiness");
const { getAwsCheck, recordAwsCheck, trustCheckPasses, awsTrustProven } = await import("@/lib/connections/aws-checks");
const { rotateConnection } = await import("@/lib/connections/service");
await import("@/lib/actions/defs");

const ACCOUNT = "123456789012";
const sts = mockClient(STSClient);
const iam = mockClient(IAMClient);
const ok = { Credentials: { ...FAKE_CREDS, Expiration: new Date(Date.now() + 900_000) } };
let sql: PlatformDbHandle;
beforeAll(async () => { sql = await openPlatformDb({ kind: "pglite" }); }, 60_000);
afterAll(async () => { await sql?.close(); });
beforeEach(() => {
  seed(); ensureEngine(); sts.reset(); iam.reset();
  sts.on(GetCallerIdentityCommand).resolves({ Account: ACCOUNT });
  setBridgeDepsForTests({ connectionSql: async () => sql, credentialBroker: async (resolveConnection) => new AwsCredentialBroker({ resolveConnection }) });
});
afterEach(() => { setBridgeDepsForTests(null); vi.unstubAllEnvs(); });

let bootstrap: IamModel;
const serve = (config: AwsConnectionConfig) => { bootstrap = bootstrapIam(config); serveIam(iam, bootstrap); };
const ready = (id: string, more: object = {}) => loadAwsDeployReadiness(sql, { workspaceId: ctx.workspaceId, connectionId: id, ...more });
const run = async (action: string, input: unknown) => (await runAction(action, ctx, input, { mode: "execute" })).result!;
async function create(accountId = ACCOUNT): Promise<{ id: string; externalId: string }> {
  const r = await run("connection.createAws", { accountId, region: "us-east-1", mode: "aws_assume_role" });
  expect(r.ok, r.error).toBe(true);
  const data = r.data as { connectionId: string; externalId: string };
  serve((await load(data.connectionId)).config as AwsConnectionConfig);
  return { id: data.connectionId, externalId: data.externalId };
}
const load = async (id: string) => (await repos.connections.get(sql, ctx.workspaceId, id))!;
const session = (id: string, purpose: "observe" | "deploy") => platformCredentialBroker(sql).withSession(
  { connectionId: id, purpose, grant: grant({ ws: ctx.workspaceId, cap: purpose === "deploy" ? "infrastructure.apply" : "infrastructure.observe" }) }, async () => "ran");
const trustOnly = (externalId: string) => (r: TrustRequest) => r.externalId === externalId;

describe("connection.verifyAws", () => {
  it("makes a connection deployable only after its roles refused other connections", async () => {
    const { id, externalId } = await create();
    trustedSts(sts, ok, () => true);
    const open = await run("connection.verifyAws", { connectionId: id });
    expect(open).toMatchObject({ ok: false, error: expect.stringMatching(/sts:ExternalId.*bootstrap parameter ExternalId/) });
    expect(open.error).not.toContain(externalId);
    expect(q.connection(id)?.status).toBe("disconnected");
    expect(await load(id)).toMatchObject({ status: "failed" });
    await expect(session(id, "deploy")).rejects.toMatchObject({ reason: "connection_not_verified" });

    trustedSts(sts, ok, trustOnly(externalId));
    expect(await run("connection.verifyAws", { connectionId: id })).toMatchObject({ ok: true });
    expect(q.connection(id)?.status).toBe("healthy");
    expect(await session(id, "deploy")).toBe("ran");
    expect(JSON.stringify([open, await load(id), await getAwsCheck(sql, await load(id), "trust")])).not.toContain(FAKE_SECRETS[1]);
  });

  it("does not stay healthy when a re-verification is throttled, and recovers on retry", async () => {
    const { id, externalId } = await create();
    trustedSts(sts, ok, trustOnly(externalId));
    expect((await run("connection.verifyAws", { connectionId: id })).ok).toBe(true);
    trustedSts(sts, ok, (r) => r.externalId === externalId || stsError("ThrottlingException"));
    expect(await run("connection.verifyAws", { connectionId: id })).toMatchObject({ ok: false, error: expect.stringMatching(/verify again/) });
    expect(q.connection(id)?.status).toBe("disconnected");
    await expect(session(id, "deploy")).rejects.toMatchObject({ code: "credential_denied" });
    trustedSts(sts, ok, trustOnly(externalId));
    expect((await run("connection.verifyAws", { connectionId: id })).ok).toBe(true);
    expect(await session(id, "deploy")).toBe("ran");
  });
});

describe("an AWS account that belongs to another workspace", () => {
  const TAKEN = "444455556666", OTHER = "ws-elsewhere";
  it("cannot be verified or deployed to here, and the answer says nothing about the other workspace", async () => {
    sts.on(GetCallerIdentityCommand).resolves({ Account: TAKEN });
    const { id, externalId } = await create(TAKEN);
    trustedSts(sts, ok, trustOnly(externalId));
    expect((await run("connection.verifyAws", { connectionId: id })).ok).toBe(true);
    expect(await session(id, "deploy")).toBe("ran");

    // The account passes to another workspace only after every connection here is revoked.
    const elsewhere = await repos.connections.create(sql, { workspaceId: OTHER, config: (await load(id)).config, createdBy: "u2" });
    expect(await repos.connections.recordVerification(sql, { workspaceId: OTHER, id: elsewhere.id, ok: true })).toMatchObject({ status: "failed" });
    await repos.connections.revokeAudited(sql, { workspaceId: ctx.workspaceId, id, actorId: ctx.actor.id });
    expect(await repos.connections.recordVerification(sql, { workspaceId: OTHER, id: elsewhere.id, ok: true })).toMatchObject({ status: "verified" });

    const again = await create(TAKEN);
    trustedSts(sts, ok, trustOnly(again.externalId));
    const refused = await run("connection.verifyAws", { connectionId: again.id });
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining("can belong to only one Zenith workspace") });
    expect(JSON.stringify([refused, await load(again.id)])).not.toContain(OTHER);
    expect(q.connection(again.id)?.status).toBe("disconnected");
    await expect(session(again.id, "deploy")).rejects.toMatchObject({ reason: "connection_not_verified" });
  });

  it("stops deploys, not reads, through a connection whose account is not confirmed here", async () => {
    sts.on(GetCallerIdentityCommand).resolves({ Account: "444455557777" });
    const { id, externalId } = await create("444455557777");
    trustedSts(sts, ok, trustOnly(externalId));
    expect((await run("connection.verifyAws", { connectionId: id })).ok).toBe(true);
    await sql.query("update platform.aws_account_claims set workspace_id = $1 where account_id = '444455557777'", [OTHER]);
    expect(await ready(id)).toMatchObject({ ok: false, reason: "account_unavailable", message: expect.not.stringContaining(OTHER) });
    await expect(session(id, "deploy")).rejects.toMatchObject({ reason: "account_unavailable", message: expect.not.stringContaining(OTHER) });
    expect(await session(id, "observe")).toBe("ran");
  });
});

describe("connections verified before the refusal check existed", () => {
  it("can still be read but must be verified again before they deploy", async () => {
    const { id, externalId } = await create();
    await repos.connections.recordVerification(sql, { workspaceId: ctx.workspaceId, id, ok: true, detail: "earlier verification" });
    trustedSts(sts, ok, trustOnly(externalId));
    expect(await session(id, "observe")).toBe("ran");
    const before = sts.commandCalls(AssumeRoleCommand).length;
    await expect(session(id, "deploy")).rejects.toMatchObject({ reason: "trust_unproven" });
    expect(sts.commandCalls(AssumeRoleCommand)).toHaveLength(before);
    expect((await run("connection.verifyAws", { connectionId: id })).ok).toBe(true);
    expect(await session(id, "deploy")).toBe("ran");
  });
});

describe("stored proof", () => {
  it("applies to one exact config, workspace and check version", async () => {
    const { id } = await create();
    const row = await load(id);
    const passed = await recordAwsCheck(sql, { workspaceId: ctx.workspaceId, connectionId: id, config: row.config, kind: "trust", outcome: "passed", checkVersion: 1 });
    expect(trustCheckPasses(passed)).toBe(true);
    expect(await awsTrustProven(sql, row)).toBe(true);
    expect(await awsTrustProven(sql, { ...row, config: { ...(row.config as AwsConnectionConfig), externalId: "zenith-changed" } })).toBe(false);
    expect(await awsTrustProven(sql, { ...row, workspaceId: "other" })).toBe(false);
    expect(trustCheckPasses({ ...passed, checkVersion: 0 })).toBe(false);
    expect(trustCheckPasses({ ...passed, outcome: "inconclusive" })).toBe(false);
    expect(trustCheckPasses(null)).toBe(false);
  });

  it("follows a rotated config only when the candidate itself refused other connections", async () => {
    const { id, externalId } = await create();
    trustedSts(sts, ok, trustOnly(externalId));
    await run("connection.verifyAws", { connectionId: id });
    const next = `arn:aws:iam::${ACCOUNT}:role/ZenithDeployV2`;
    const rotate = () => rotateConnection(ctx, { connectionId: id, patch: { deployRoleArn: next }, promote: true, retirePreviousRunner: false });
    // The rotated role carries the same policies as the current one.
    bootstrap.roles[next] = structuredClone(bootstrap.roles[((await load(id)).config as AwsConnectionConfig).deployRoleArn]);
    trustedSts(sts, ok, (r) => r.externalId === externalId || r.roleArn === next);
    expect(await rotate()).toMatchObject({ verified: false, promoted: false, detail: expect.stringMatching(/deploy role also accepts/) });
    expect(await session(id, "deploy")).toBe("ran"); // the live access is untouched
    trustedSts(sts, ok, trustOnly(externalId));
    expect(await rotate()).toMatchObject({ verified: true, promoted: true });
    expect(await load(id)).toMatchObject({ config: { deployRoleArn: next } });
    expect(await session(id, "deploy")).toBe("ran");
  });

  it("keeps offering the same new external ID until the customer trusts it, and a fresh one afterwards", async () => {
    const { id, externalId } = await create();
    trustedSts(sts, ok, trustOnly(externalId));
    await run("connection.verifyAws", { connectionId: id });
    const rotate = () => rotateConnection(ctx, { connectionId: id, patch: { rotateExternalId: true }, promote: true, retirePreviousRunner: false });
    const first = await rotate();
    expect(first).toMatchObject({ verified: false, promoted: false, externalId: expect.stringMatching(/^zenith-[0-9a-f]{32}$/) });
    expect(first.externalId).not.toBe(externalId);
    // The customer now adds the ID Zenith showed them, next to the current one.
    trustedSts(sts, ok, (r) => r.externalId === externalId || r.externalId === first.externalId);
    expect(await rotate()).toMatchObject({ verified: true, promoted: true, externalId: first.externalId });
    expect(await load(id)).toMatchObject({ config: { externalId: first.externalId } });
    const later = await rotate();
    expect(later).toMatchObject({ verified: false, promoted: false });
    expect([externalId, first.externalId]).not.toContain(later.externalId);
  });
});

describe("may this connection deploy now", () => {
  const verified = async () => {
    const made = await create();
    trustedSts(sts, ok, trustOnly(made.externalId));
    expect(await run("connection.verifyAws", { connectionId: made.id })).toMatchObject({ ok: true, data: { status: "healthy", canDeploy: true } });
    return made;
  };

  it("yes after a complete verification, and no for everyone and everything else", async () => {
    const { id } = await create();
    expect(await ready(id)).toMatchObject({ ok: false, reason: "not_verified" });
    const { id: good } = await verified();
    const yes = await ready(good);
    expect(yes).toMatchObject({ ok: true, policyVersion: expect.stringMatching(/^sha256:/) });
    expect(await loadAwsDeployReadiness(sql, { workspaceId: "other", connectionId: good })).toMatchObject({ ok: false, reason: "not_found" });
    expect(await ready("missing")).toMatchObject({ ok: false, reason: "not_found" });
    expect(await ready(good, { now: new Date(Date.now() + 8 * 24 * 3600_000) })).toMatchObject({ ok: false, reason: "permissions_expired" });
    expect(await ready(good, { resourceTypes: ["aws_ecs_service", "random_id"] })).toMatchObject({ ok: true });
    expect(await ready(good, { resourceTypes: ["aws_route53_record"] })).toMatchObject({ ok: false, reason: "permissions_insufficient", message: expect.stringMatching(/Route53HostedZoneArns/) });
    expect(await ready(good, { resourceTypes: ["aws_new_thing"] })).toMatchObject({ ok: false, reason: "unsupported_resource" });
    await repos.connections.revokeAudited(sql, { workspaceId: ctx.workspaceId, id: good, actorId: ctx.actor.id });
    expect(await ready(good)).toMatchObject({ ok: false, reason: "revoked" });
  });

  it("no when only the trust was proven, or the connection was verified before either check", async () => {
    const { id } = await create();
    await repos.connections.recordVerification(sql, { workspaceId: ctx.workspaceId, id, ok: true, detail: "earlier verification" });
    expect(await ready(id)).toMatchObject({ ok: false, reason: "trust_unproven" });
    await recordAwsCheck(sql, { workspaceId: ctx.workspaceId, connectionId: id, config: (await load(id)).config, kind: "trust", outcome: "passed", checkVersion: 1 });
    expect(await ready(id)).toMatchObject({ ok: false, reason: "permissions_unknown" });
  });

  it("no when the stored check looked for a different set of permissions", async () => {
    const { id } = await verified();
    const stored = (await getAwsCheck(sql, await load(id), "deploy_permissions"))!;
    await recordAwsCheck(sql, { workspaceId: ctx.workspaceId, connectionId: id, config: (await load(id)).config, kind: "deploy_permissions", outcome: "passed", checkVersion: stored.checkVersion, policyVersion: stored.policyVersion, detail: { ...stored.detail, requirementsDigest: "0".repeat(64) }, ttlSec: 3600 });
    expect(await ready(id)).toMatchObject({ ok: false, reason: "permissions_unknown" });
  });

  it.each<[string, () => void, string, RegExp]>([
    ["a missing action", () => { for (const [arn, p] of Object.entries(bootstrap.policies)) if (arn.includes("ZenithDeployCompute")) p.Statement = p.Statement.filter((s) => s.Sid !== "EcsManageZenithResources"); }, "permissions_insufficient", /ecs:/],
    ["an excessive action", () => { for (const [arn, r] of Object.entries(bootstrap.roles)) if (arn.includes("ZenithDeployRole")) r.inline.Extra = { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "*", Resource: "*" }] }; }, "permissions_insufficient", /more access than Zenith accepts/],
    ["a bootstrap stack without the read permission", () => { bootstrap.errors.GetRoleCommand = iamError("AccessDenied"); }, "permissions_unreadable", /Update your Zenith bootstrap stack/],
  ])("keeps read access but neither healthy nor deployable with %s", async (_name, change, reason, message) => {
    const { id, externalId } = await create();
    change();
    trustedSts(sts, ok, trustOnly(externalId));
    expect(await run("connection.verifyAws", { connectionId: id })).toMatchObject({ ok: false, error: expect.stringMatching(message), data: { status: "degraded", canDeploy: false } });
    expect(q.connection(id)?.status).toBe("degraded");
    expect(await session(id, "observe")).toBe("ran");
    expect(await ready(id)).toMatchObject({ ok: false, reason, message: expect.stringMatching(message) });
  });

  it("limits a narrowed bootstrap to its own environments", async () => {
    const { id, externalId } = await create();
    serveIam(iam, bootstrapIam((await load(id)).config as AwsConnectionConfig, { EnvironmentTagValue: "env-prod" }));
    trustedSts(sts, ok, trustOnly(externalId));
    expect((await run("connection.verifyAws", { connectionId: id })).ok).toBe(true);
    expect(await ready(id, { environmentId: "env-prod" })).toMatchObject({ ok: true });
    expect(await ready(id, { environmentId: "env-staging" })).toMatchObject({ ok: false, reason: "environment_out_of_scope" });
  });
});
