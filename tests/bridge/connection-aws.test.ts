/** Real PGlite connection repositories; verification transport is explicitly fake. */
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformDbHandle } from "@/lib/controlplane/db";
import type { AwsConnectionConfig } from "@/lib/credentials/types";
import { tempDataDir } from "../_support/data-dir";
tempDataDir("zenith-bridge-connections-", { fast: true });
const { ctx, seed } = await import("./support");
const { db, q, readAudit } = await import("@/lib/db/store");
const { runAction } = await import("@/lib/actions/core");
const { ensureEngine } = await import("@/lib/engine/engine");
const { openPlatformDb, repos } = await import("@/lib/controlplane/db");
const { setBridgeDepsForTests } = await import("@/lib/bridge/deps");
const { isExternalId } = await import("@/lib/credentials/aws/arn");
const { resetTemplateCheckCache } = await import("@/lib/credentials/aws/template-check");
await import("@/lib/actions/defs");
const input = { accountId: "123456789012", region: "us-east-1", observeRoleArn: "arn:aws:iam::123456789012:role/ZenithObserve", deployRoleArn: "arn:aws:iam::123456789012:role/ZenithDeploy" };
const exec = async (action: string, value: unknown = input, actorId = ctx.actor.id) => (await runAction(action, { ...ctx, actor: { ...ctx.actor, id: actorId } }, value, { mode: "execute" })).result!;
const plan = async (value: unknown = input) => (await runAction("connection.createAws", ctx, value, { mode: "plan" })).plan!;
let sql: PlatformDbHandle;
const verify = vi.fn(async (_role?: "observe" | "deploy") => ({ ok: true, detail: "Assumed the observe role in account 123456789012." }));
beforeAll(async () => { sql = await openPlatformDb({ kind: "pglite" }); }, 60_000);
afterAll(async () => { await sql?.close(); });
beforeEach(() => {
  seed(); ensureEngine(); vi.clearAllMocks();
  verify.mockResolvedValue({ ok: true, detail: "Assumed the observe role in account 123456789012." });
  vi.stubEnv("ZENITH_OIDC_ISSUER", "https://bridge.example.com/api/oidc");
  resetTemplateCheckCache();
  setBridgeDepsForTests({ connectionSql: async () => sql, credentialBroker: async (resolve) => ({ verifyConnection: async (id, opts) => { expect((await resolve(id))?.workspaceId).toBe(opts.workspaceId); return verify(opts.role); } }) });
});
afterEach(() => { setBridgeDepsForTests(null); vi.unstubAllEnvs(); });

describe("strict validation", () => {
  it.each([
    { observeRoleArn: "not-an-arn" }, { deployRoleArn: "arn:aws:iam::000000000000:role/foreign" },
    { region: "moon-1" }, { accountId: "12345678901" }, { accessKeyId: "CANARY" }, { secretAccessKey: "CANARY" },
    { externalId: "caller-supplied" }, { sessionDurationSec: 899 }, { sessionDurationSec: 3601 }, { stateBucket: "bad..bucket" },
    { permissionsBoundaryArn: "arn:aws:iam::000000000000:policy/foreign" }, { stateKmsKeyArn: "invalid" }, { codeBuildRoleArn: "not-an-arn" },
    { bootstrapNameSuffix: "team-a" }, { bootstrapNameSuffix: "-" }, { bootstrapNameSuffix: "-Team-a" }, { bootstrapNameSuffix: "-team/a" }, { bootstrapNameSuffix: "-team-a\n" }, { bootstrapNameSuffix: `-${"a".repeat(20)}` },
    { observeRoleArn: "arn:aws-cn:iam::123456789012:role/Observe" }, { deployRoleArn: "arn:aws-us-gov:iam::123456789012:role/Deploy" },
    { codeBuildRoleArn: "arn:aws-cn:iam::123456789012:role/build" }, { codeBuildRoleArn: "arn:aws:iam::210987654321:role/build" },
    { secretWriterRoleArn: "not-an-arn" }, { secretWriterRoleArn: "arn:aws:iam::210987654321:role/ZenithSecretWriterRole" },
    { secretWriterRoleArn: "arn:aws:iam::123456789012:role/ZenithDeploy" }, { secretWriterRoleArn: "arn:aws:iam::123456789012:role/ZenithObserve" },
    { stateKmsKeyArn: "arn:aws-cn:kms:cn-north-1:123456789012:key/abcd" }, { stateKmsKeyArn: "arn:aws-us-gov:kms:us-gov-west-1:123456789012:key/abcd" },
    { stateKmsKeyArn: "arn:aws:kms:us-east-1:210987654321:key/abcd" }, { stateKmsKeyArn: "arn:aws:kms:us-west-2:123456789012:key/abcd" },
  ])("rejects invalid input %j before any write", async (bad) => {
    const r = await exec("connection.createAws", { ...input, ...bad }); expect(r.ok).toBe(false); expect(r.summary).toBe("Invalid input."); expect(JSON.stringify(r)).not.toContain("CANARY"); expect(db().connections).toHaveLength(1);
  });
});
it("plan names bootstrap path, issuer host, permission limits and honest placeholder", async () => {
  const p = await plan(); expect(p.blocked).toBeUndefined();
  const prose = p.details.join(" "); expect(prose).toContain("deploy/aws/zenith-connection.cfn.yaml"); expect(prose).toContain("deploy/aws/tofu-module"); expect(prose).toContain("bridge.example.com/api/oidc"); expect(prose).toContain(`zenith:ws:${ctx.workspaceId}:conn:<connection-id>`); expect(prose).toContain("right after creation"); expect(prose).toContain("cannot read secret values"); expect(prose).toContain("No live verification");
});
it("creates linked records with exactly the same id, pending verification and real subject", async () => {
  const r = await exec("connection.createAws"); expect(r.ok).toBe(true);
  const data = r.data as { connectionId: string; subject: string };
  const conn = q.connection(data.connectionId)!; const platform = await repos.connections.get(sql, ctx.workspaceId, data.connectionId);
  expect(conn).toMatchObject({ provider: "aws", status: "connecting", platformConnectionId: data.connectionId });
  expect(platform).toMatchObject({ id: data.connectionId, legacyConnectionId: data.connectionId, status: "pending_verification", config: { mode: "oidc_web_identity", accountId: input.accountId, bootstrapNameSuffix: "" } });
  expect(data.subject).toBe(`zenith:ws:${ctx.workspaceId}:conn:${data.connectionId}`); expect(verify).not.toHaveBeenCalled();
});
it("saves the bootstrap's distinct secret writer role on the connection", async () => {
  const secretWriterRoleArn = "arn:aws:iam::123456789012:role/ZenithSecretWriterRole";
  const result = await exec("connection.createAws", { ...input, secretWriterRoleArn });
  expect(result.ok).toBe(true);
  const { connectionId } = result.data as { connectionId: string };
  expect((await repos.connections.get(sql, ctx.workspaceId, connectionId))?.config).toMatchObject({ secretWriterRoleArn });
});
it.each(["-team-a", `-${"a".repeat(19)}`])("round trips bootstrap suffix %j through the saved connection", async (bootstrapNameSuffix) => {
  const result = await exec("connection.createAws", { ...input, bootstrapNameSuffix });
  expect(result.ok).toBe(true);
  const { connectionId } = result.data as { connectionId: string };
  expect(await repos.connections.get(sql, ctx.workspaceId, connectionId)).toMatchObject({ config: { bootstrapNameSuffix } });
});
it("assume-role generates distinct valid ExternalIds and names ZenithPrincipalArn", async () => {
  const a = await exec("connection.createAws", { ...input, mode: "aws_assume_role" }); const b = await exec("connection.createAws", { ...input, mode: "aws_assume_role" });
  const data = a.data as { connectionId: string; externalId: string; requiredTemplateParameter: string };
  expect(isExternalId(data.externalId)).toBe(true); expect(data.externalId).toMatch(/^zenith-[a-f0-9]{32}$/); expect(data.externalId).not.toBe((b.data as typeof data).externalId); expect(data.requiredTemplateParameter).toBe("ZenithPrincipalArn");
  const platform = await repos.connections.get(sql, ctx.workspaceId, data.connectionId); expect((platform!.config as AwsConnectionConfig).externalId).toBe(data.externalId);
});
describe("one-click connection", () => {
  const minimal = { accountId: "123456789012", region: "ap-south-1" };
  const BYTES = new TextEncoder().encode("AWSTemplateFormatVersion: '2010-09-09'\n");
  const DIGEST = createHash("sha256").update(BYTES).digest("hex");
  const TEMPLATE = `https://zenith-templates.s3.us-east-1.amazonaws.com/aws/connection/${DIGEST}.yaml`;
  const publish = (bytes: Uint8Array<ArrayBuffer> = BYTES) => { const fetchMock = vi.fn(async () => new Response(bytes, { status: 200 })); vi.stubGlobal("fetch", fetchMock); vi.stubEnv("ZENITH_AWS_CONNECTION_TEMPLATE_SHA256", DIGEST); return fetchMock; };
  afterEach(() => { vi.unstubAllGlobals(); });
  type Data = { connectionId: string; subject: string; mode: string; bootstrapNameSuffix: string; roleArns: Record<string, string>; launch: { stackName: string; parameters: Record<string, string>; url?: string; templateUrl?: string; notice?: string }; zenithPrincipalArn?: string; externalId?: string };

  it("derives the role ARNs from the account and a generated suffix, and saves exactly those", async () => {
    const r = await exec("connection.createAws", minimal); expect(r.ok).toBe(true);
    const data = r.data as Data;
    expect(data.bootstrapNameSuffix).toMatch(/^-z[0-9a-z]{8}$/);
    expect(data.roleArns).toEqual({
      observeRoleArn: `arn:aws:iam::123456789012:role/ZenithObserveRole${data.bootstrapNameSuffix}`,
      deployRoleArn: `arn:aws:iam::123456789012:role/ZenithDeployRole${data.bootstrapNameSuffix}`,
      secretWriterRoleArn: `arn:aws:iam::123456789012:role/ZenithSecretWriterRole${data.bootstrapNameSuffix}`,
      codeBuildRoleArn: `arn:aws:iam::123456789012:role/zenith-codebuild${data.bootstrapNameSuffix}`,
    });
    const platform = await repos.connections.get(sql, ctx.workspaceId, data.connectionId);
    expect(platform?.config).toMatchObject({ ...data.roleArns, bootstrapNameSuffix: data.bootstrapNameSuffix, accountId: "123456789012", region: "ap-south-1", mode: "oidc_web_identity" });
    const other = (await exec("connection.createAws", minimal)).data as Data;
    expect(other.bootstrapNameSuffix).not.toBe(data.bootstrapNameSuffix);
  });

  it("saves a separately supplied customer builder identity without silently replacing it with the default",async()=>{
    const codeBuildRoleArn="arn:aws:iam::123456789012:role/CustomerBuilder";
    const result=await exec("connection.createAws",{...minimal,codeBuildRoleArn});expect(result.ok).toBe(true);
    const data=result.data as Data;
    expect(data.roleArns.codeBuildRoleArn).toBe(codeBuildRoleArn);
    expect((await repos.connections.get(sql,ctx.workspaceId,data.connectionId))?.config).toMatchObject({codeBuildRoleArn});
    const bad=await exec("connection.createAws",{...minimal,bootstrapNameSuffix:"",codeBuildRoleArn:"arn:aws:iam::123456789012:role/ZenithObserveRole"});
    expect(bad.ok).toBe(false);
  });
  it("returns the values to prefill, and a link only once the template is published", async () => {
    const without = (await exec("connection.createAws", minimal)).data as Data;
    expect(without.launch.url).toBeUndefined();
    expect(without.launch).toMatchObject({ stackName: `zenith-connection${without.bootstrapNameSuffix}`, parameters: { ZenithIssuerHost: "bridge.example.com/api/oidc", ZenithOidcSubject: without.subject, CreateOidcProvider: "yes", NameSuffix: without.bootstrapNameSuffix } });

    vi.stubEnv("ZENITH_AWS_CONNECTION_TEMPLATE_URL", TEMPLATE); publish();
    const data = (await exec("connection.createAws", minimal)).data as Data;
    const url = new URL(data.launch.url!);
    expect(url.host).toBe("ap-south-1.console.aws.amazon.com");
    const query = new URLSearchParams(url.hash.replace(/^#\/stacks\/create\/review\?/, ""));
    expect(query.get("templateURL")).toBe(TEMPLATE);
    expect(query.get("param_ZenithOidcSubject")).toBe(`zenith:ws:${ctx.workspaceId}:conn:${data.connectionId}`);
  });

  it("defaults to AssumeRole with the server's principal when the installation has a broker role", async () => {
    vi.stubEnv("ZENITH_AWS_BROKER_PRINCIPAL_ARN", "arn:aws:iam::210987654321:role/zenith-broker");
    vi.stubEnv("ZENITH_AWS_CONNECTION_TEMPLATE_URL", TEMPLATE); publish();
    const r = await exec("connection.createAws", minimal); expect(r.ok).toBe(true);
    const data = r.data as Data;
    expect(data.mode).toBe("aws_assume_role");
    expect(data.zenithPrincipalArn).toBe("arn:aws:iam::210987654321:role/zenith-broker");
    expect(data.launch.parameters).toEqual({ ZenithPrincipalArn: "arn:aws:iam::210987654321:role/zenith-broker", ExternalId: data.externalId, CreateOidcProvider: "no", NameSuffix: data.bootstrapNameSuffix });
    expect(data.launch.url).toContain("param_ExternalId=");
    const platform = await repos.connections.get(sql, ctx.workspaceId, data.connectionId);
    expect(platform?.config).toMatchObject({ mode: "aws_assume_role", externalId: data.externalId });
    // An explicit choice still wins.
    expect(((await exec("connection.createAws", { ...minimal, mode: "oidc_web_identity" })).data as Data).mode).toBe("oidc_web_identity");
  });

  it("fails closed to the manual path when the published bytes do not match the digest in the URL", async () => {
    vi.stubEnv("ZENITH_AWS_CONNECTION_TEMPLATE_URL", TEMPLATE); publish(new TextEncoder().encode("tampered"));
    const r = await exec("connection.createAws", minimal); expect(r.ok).toBe(true);
    const data = r.data as Data;
    expect(data.launch.url).toBeUndefined(); expect(data.launch.templateUrl).toBeUndefined(); expect(data.launch.notice).toContain("manual setup");
    expect(data.launch.parameters.NameSuffix).toBe(data.bootstrapNameSuffix);
  });

  it("defaults CreateOidcProvider to no only when this workspace already verified an OIDC connection for the account", async () => {
    const first = (await exec("connection.createAws", minimal)).data as Data;
    expect(first.launch.parameters.CreateOidcProvider).toBe("yes");
    expect((await exec("connection.verifyAws", { connectionId: first.connectionId })).ok).toBe(true);
    expect(((await exec("connection.createAws", minimal)).data as Data).launch.parameters.CreateOidcProvider).toBe("no");
    expect(((await exec("connection.createAws", { ...minimal, accountId: "210987654321" })).data as Data).launch.parameters.CreateOidcProvider).toBe("yes");
  });

  it("never lets another workspace's connection change the default", async () => {
    const config = { provider: "aws", mode: "oidc_web_identity", accountId: "333333333333", region: "ap-south-1", observeRoleArn: "arn:aws:iam::333333333333:role/o", deployRoleArn: "arn:aws:iam::333333333333:role/d", bootstrapNameSuffix: "" } as AwsConnectionConfig;
    const foreign = await repos.connections.create(sql, { workspaceId: "other", createdBy: "other", config });
    await repos.connections.recordVerification(sql, { workspaceId: "other", id: foreign.id, ok: true });
    expect(((await exec("connection.createAws", { ...minimal, accountId: "333333333333" })).data as Data).launch.parameters.CreateOidcProvider).toBe("yes");
  });

  it("refuses half-derived input and a caller-chosen principal", async () => {
    for (const bad of [{ observeRoleArn: input.observeRoleArn }, { deployRoleArn: input.deployRoleArn }, { secretWriterRoleArn: "arn:aws:iam::123456789012:role/ZenithSecretWriterRole" }, { zenithPrincipalArn: "arn:aws:iam::210987654321:role/attacker" }]) {
      const r = await exec("connection.createAws", { ...minimal, ...bad });
      expect(r.ok).toBe(false); expect(r.summary).toBe("Invalid input.");
    }
  });

  it("a malformed installation setting blocks creation without echoing the value", async () => {
    vi.stubEnv("ZENITH_AWS_CONNECTION_TEMPLATE_URL", "https://example.com/CANARY.yaml");
    const r = await exec("connection.createAws", minimal);
    expect(r.ok).toBe(false); expect(JSON.stringify(r)).not.toContain("CANARY");
  });
});

it("OIDC issuer missing blocks plan and execute, assume-role remains possible", async () => {
  vi.stubEnv("ZENITH_OIDC_ISSUER", ""); expect((await plan()).blocked).toContain("ZENITH_OIDC_ISSUER"); expect((await exec("connection.createAws")).ok).toBe(false);
  expect((await exec("connection.createAws", { ...input, mode: "aws_assume_role" })).ok).toBe(true);
});
it("an HTTP loopback issuer is unusable for live AWS trust", async () => {
  vi.stubEnv("ZENITH_OIDC_ISSUER", "http://127.0.0.1:3000/api/oidc"); expect((await plan()).blocked).toContain("public HTTPS");
});
it("editor cannot create and viewer cannot verify", async () => {
  expect((await exec("connection.createAws", input, "editor")).error).toContain("role_denied");
  expect((await exec("connection.verifyAws", { connectionId: "bridge-connection" }, "viewer")).error).toContain("role_denied");
});
it.each([true, false])("verification projects both records (ok=%s)", async (ok) => {
  const r = await exec("connection.createAws"); const { connectionId } = r.data as { connectionId: string };
  verify.mockResolvedValue({ ok, detail: ok ? "Observe identity verified." : "Trust was denied." });
  const verified = await exec("connection.verifyAws", { connectionId }, "editor"); expect(verified.ok).toBe(ok); expect(verify.mock.calls.map(([role]) => role)).toEqual(ok ? ["observe", "deploy"] : ["observe"]);
  expect(q.connection(connectionId)).toMatchObject({ status: ok ? "healthy" : "disconnected", lastCheckedAt: expect.any(String) });
  expect(await repos.connections.get(sql, ctx.workspaceId, connectionId)).toMatchObject({ status: ok ? "verified" : "failed", verificationDetail: ok ? "Observe and deploy role identities verified; permissions remain unverified." : "Observe role: identity could not be verified." });
});
it("a deploy-role failure keeps the connection unhealthy and names the deploy role", async () => {
  const { connectionId } = (await exec("connection.createAws")).data as { connectionId: string };
  verify.mockImplementation(async (role) => role === "deploy" ? { ok: false, detail: "The deploy role belongs to account 999999999999, but the connection is configured for 123456789012." } : { ok: true, detail: "Assumed the observe role in account 123456789012." });
  const result = await exec("connection.verifyAws", { connectionId }); expect(result.ok).toBe(false); expect(result.error).toMatch(/^Deploy role: /);
  expect(q.connection(connectionId)).toMatchObject({ status: "disconnected" });
  expect(await repos.connections.get(sql, ctx.workspaceId, connectionId)).toMatchObject({ status: "failed" });
});
it("an observe-only connection (no deploy role) still verifies", async () => {
  const id = "observe-only-1"; const config = { provider: "aws", mode: "oidc_web_identity", accountId: "123456789012", region: "us-east-1", observeRoleArn: input.observeRoleArn, deployRoleArn: "", bootstrapNameSuffix: "" } as AwsConnectionConfig;
  await repos.connections.create(sql, { id, legacyConnectionId: id, workspaceId: ctx.workspaceId, createdBy: ctx.actor.id, config });
  db().connections.push({ id, workspaceId: ctx.workspaceId, provider: "aws", label: "observe only", region: "us-east-1", status: "connecting", grantedPermissions: [], platformConnectionId: id, createdAt: new Date().toISOString() });
  const result = await exec("connection.verifyAws", { connectionId: id }); expect(result.ok).toBe(true);
  expect(verify.mock.calls.map(([role]) => role)).toEqual(["observe"]);
});
it("foreign ids and revoked platform connections cannot verify", async () => {
  const r = await exec("connection.createAws"); const { connectionId } = r.data as { connectionId: string };
  q.connection(connectionId)!.workspaceId = "foreign";
  const foreign = await exec("connection.verifyAws", { connectionId }); const missing = await exec("connection.verifyAws", { connectionId: "missing" }); expect(foreign.error?.replace(connectionId, "missing")).toBe(missing.error); expect(foreign.error).toContain("does not exist"); expect(verify).not.toHaveBeenCalled();
  q.connection(connectionId)!.workspaceId = ctx.workspaceId; await repos.connections.revoke(sql, ctx.workspaceId, connectionId);
  expect((await exec("connection.verifyAws", { connectionId })).ok).toBe(false); expect(verify).not.toHaveBeenCalled();
});
it("platform resolver is tenant-scoped even for a corrupted legacy link", async () => {
  const foreign = await repos.connections.create(sql, { workspaceId: "other", createdBy: "other", config: { ...input, provider: "aws", mode: "oidc_web_identity" } });
  q.connection("bridge-connection")!.platformConnectionId = foreign.id;
  expect((await exec("connection.verifyAws", { connectionId: "bridge-connection" })).ok).toBe(false); expect(verify).not.toHaveBeenCalled();
});
it("transport errors expose no credential canary in results, records or audit", async () => {
  const r = await exec("connection.createAws"); const { connectionId } = r.data as { connectionId: string }; verify.mockRejectedValueOnce(new Error("CANARY-secret-session"));
  const result = await exec("connection.verifyAws", { connectionId }); expect(result.ok).toBe(false);
  expect(JSON.stringify({ result, conn: q.connection(connectionId), platform: await repos.connections.get(sql, ctx.workspaceId, connectionId), audit: readAudit() })).not.toContain("CANARY");
});

it.each(["rotation","revocation","role loss","product rebinding"] as const)("does not verify a different saved record after %s during an identity read",async why=>{
  const saved=await exec("connection.createAws");const {connectionId}=saved.data as {connectionId:string};
  verify.mockImplementationOnce(async()=>{
    if(why==="rotation")await sql.query("update platform.provider_connections set config=jsonb_set(config,'{observeRoleArn}',to_jsonb($2::text)) where id=$1",[connectionId,input.observeRoleArn+"Changed"]);
    if(why==="revocation")await repos.connections.revoke(sql,ctx.workspaceId,connectionId);
    if(why==="role loss")db().members.find(m=>m.workspaceId===ctx.workspaceId&&m.id==="editor")!.role="viewer";
    if(why==="product rebinding")q.connection(connectionId)!.region="ap-south-1";
    return {ok:true,detail:"synthetic probe success"};
  });
  const result=await exec("connection.verifyAws",{connectionId},"editor");
  expect(result.ok).toBe(false);expect(verify.mock.calls.map(([role])=>role)).toEqual(["observe"]);
  expect(q.connection(connectionId)?.status).not.toBe("healthy");expect((await repos.connections.get(sql,ctx.workspaceId,connectionId))?.status).not.toBe("verified");
});
it("rejects a legacy shared role even when paths/case differ before an AWS transport can run",async()=>{
  const bad={...input,deployRoleArn:`arn:aws:iam::${input.accountId}:role/folder/ZENITHOBSERVE`};
  const out=await exec("connection.createAws",bad);expect(out.ok).toBe(false);
  const saved=await exec("connection.createAws");const {connectionId}=saved.data as {connectionId:string};
  await sql.query("update platform.provider_connections set config=jsonb_set(config,'{deployRoleArn}',to_jsonb($2::text)) where id=$1",[connectionId,bad.deployRoleArn]);
  expect((await exec("connection.verifyAws",{connectionId})).ok).toBe(false);expect(verify).not.toHaveBeenCalled();
});
it("does not treat demo PGlite as hosted verification authority",async()=>{
  const saved=await exec("connection.createAws");const {connectionId}=saved.data as {connectionId:string};
  vi.stubEnv("ZENITH_BETA_PROFILE","aws-private");
  expect((await exec("connection.verifyAws",{connectionId})).ok).toBe(false);expect(verify).not.toHaveBeenCalled();
});

it("a half-configured hosted auth does not substitute the local rehearsal for current PostgreSQL membership",async()=>{
  const {connectionId}=(await exec("connection.createAws")).data as {connectionId:string};
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://fixture.invalid");
  expect((await exec("connection.verifyAws",{connectionId})).ok).toBe(false);
  expect(verify).not.toHaveBeenCalled();
  expect((await repos.connections.get(sql,ctx.workspaceId,connectionId))?.status).toBe("pending_verification");
});
