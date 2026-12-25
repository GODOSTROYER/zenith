/** Real PGlite store and the real AWS broker over mocked STS: what a stored trust result allows. No AWS account is contacted. */
import { AssumeRoleCommand, GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { mockClient } from "aws-sdk-client-mock";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformDbHandle } from "@/lib/controlplane/db";
import type { AwsConnectionConfig } from "@/lib/credentials/types";
import { tempDataDir } from "../_support/data-dir";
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
const { getAwsCheck, recordAwsCheck, trustCheckPasses, awsTrustProven } = await import("@/lib/connections/aws-checks");
const { rotateConnection } = await import("@/lib/connections/service");
await import("@/lib/actions/defs");

const ACCOUNT = "123456789012";
const sts = mockClient(STSClient);
const ok = { Credentials: { ...FAKE_CREDS, Expiration: new Date(Date.now() + 900_000) } };
let sql: PlatformDbHandle;
beforeAll(async () => { sql = await openPlatformDb({ kind: "pglite" }); }, 60_000);
afterAll(async () => { await sql?.close(); });
beforeEach(() => {
  seed(); ensureEngine(); sts.reset();
  sts.on(GetCallerIdentityCommand).resolves({ Account: ACCOUNT });
  setBridgeDepsForTests({ connectionSql: async () => sql, credentialBroker: async (resolveConnection) => new AwsCredentialBroker({ resolveConnection }) });
});
afterEach(() => { setBridgeDepsForTests(null); vi.unstubAllEnvs(); });

const run = async (action: string, input: unknown) => (await runAction(action, ctx, input, { mode: "execute" })).result!;
async function create(): Promise<{ id: string; externalId: string }> {
  const r = await run("connection.createAws", { accountId: ACCOUNT, region: "us-east-1", mode: "aws_assume_role" });
  expect(r.ok, r.error).toBe(true);
  const data = r.data as { connectionId: string; externalId: string };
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
    trustedSts(sts, ok, (r) => r.externalId === externalId || r.roleArn === next);
    expect(await rotate()).toMatchObject({ verified: false, promoted: false, detail: expect.stringMatching(/deploy role also accepts/) });
    expect(await session(id, "deploy")).toBe("ran"); // the live access is untouched
    trustedSts(sts, ok, trustOnly(externalId));
    expect(await rotate()).toMatchObject({ verified: true, promoted: true });
    expect(await load(id)).toMatchObject({ config: { deployRoleArn: next } });
    expect(await session(id, "deploy")).toBe("ran");
  });
});
