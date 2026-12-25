/** Mocked STS: which trust policies pass verification, and what every other answer does. No AWS account is contacted. */
import { AssumeRoleCommand, AssumeRoleWithWebIdentityCommand, GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { IAMClient } from "@aws-sdk/client-iam";
import { mockClient } from "aws-sdk-client-mock";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AwsCredentialBroker } from "@/lib/credentials/aws";
import { DENY_ALL_SESSION_POLICY } from "@/lib/credentials/aws/trust-refusal";
import { assertNoCredentialLeak } from "@/lib/credentials/redact";
import { LocalJwkSigner } from "@/lib/credentials/signing";
import type { AwsConnectionConfig, CredentialEventDraft } from "@/lib/credentials/types";
import { ACCOUNT, FAKE_CREDS, FAKE_SECRETS, ISSUER, connection, grant, makeKeys, stsError, templateTrust, trustedSts, type TrustRequest } from "./helpers";

const sts = mockClient(STSClient);
mockClient(IAMClient); // the deploy step also reads policies; tests/credentials/aws/deploy-permissions.test.ts covers that
let signer: LocalJwkSigner;
beforeAll(async () => { signer = LocalJwkSigner.fromJwk("T", (await makeKeys()).rsa.privateJwk, { alg: "RS256" }); });

const ok = { Credentials: { ...FAKE_CREDS, Expiration: new Date(Date.now() + 900_000) }, AssumedRoleUser: { Arn: `arn:aws:sts::${ACCOUNT}:assumed-role/Zenith/x`, AssumedRoleId: "AROAEXAMPLE:x" } };
const WRITER = `arn:aws:iam::${ACCOUNT}:role/ZenithSecretWriterRole`;
const assumeRole: Partial<AwsConnectionConfig> = { mode: "aws_assume_role", externalId: "zx-1234567890" };
const oidc: Partial<AwsConnectionConfig> = { mode: "oidc_web_identity" };

beforeEach(() => {
  sts.reset();
  sts.on(GetCallerIdentityCommand).resolves({ Account: ACCOUNT });
});

function setup(config: Partial<AwsConnectionConfig>, trust?: (r: TrustRequest) => boolean | Error) {
  trustedSts(sts, ok, trust);
  const events: CredentialEventDraft[] = [];
  const broker = new AwsCredentialBroker({ resolveConnection: async () => connection({}, config), emit: (e) => void events.push(e), oidc: { signer, issuer: ISSUER } });
  return { broker, events, verify: (role: "observe" | "deploy" = "observe") => broker.verifyConnection("conn_1", { role }) };
}
const genuine = templateTrust;

describe.each(["observe", "deploy"] as const)("%s role", (role) => {
  it.each([["AssumeRole", assumeRole], ["OIDC", oidc]] as const)("passes when only this connection is trusted (%s)", async (_name, config) => {
    expect(await setup(config).verify(role)).toMatchObject({ ok: true, trust: "exclusive" });
  });

  it.each<[string, Partial<AwsConnectionConfig>, (r: TrustRequest) => boolean, RegExp]>([
    ["no external-ID condition or a wildcard principal", assumeRole, () => true, /external ID.*sts:ExternalId/],
    ["external-ID pattern instead of the exact value", assumeRole, (r) => genuine(r) || !!r.externalId?.startsWith("zenith-"), /different external ID/],
    ["external ID checked only when present", assumeRole, (r) => genuine(r) || r.externalId === undefined, /no external ID/],
    ["external ID required only for tagged sessions", assumeRole, (r) => genuine(r) || !r.tagged, /external ID/],
    ["tags checked in place of the external ID", assumeRole, (r) => genuine(r) || r.tagged, /external ID/],
    ["workspace-wide subject", oidc, (r) => !!r.subject?.startsWith("zenith:ws:ws_1:conn:"), /StringEquals "zenith\.test\/api\/oidc:sub" to exactly "zenith:ws:ws_1:conn:conn_1"/],
    ["any subject", oidc, () => true, /ZenithOidcSubject/],
    ["subject required only for tagged sessions", oidc, (r) => genuine(r) || !r.tagged, /other connections/],
  ])("fails with %s", async (_name, config, trust, message) => {
    const h = setup(config, trust);
    const out = await h.verify(role);
    expect(out).toMatchObject({ ok: false, trust: "not_exclusive" });
    expect(out.detail).toMatch(message);
    expect(out.detail).toContain(`${role} role`);
    expect(h.events.at(-1)).toMatchObject({ type: "credential.denied", workspaceId: "ws_1", data: { reason: "trust_not_exclusive", connectionId: "conn_1" } });
    assertNoCredentialLeak([out, h.events], { secrets: FAKE_SECRETS });
  });

  it.each(["ThrottlingException", "TimeoutError", "ExpiredToken", "ExpiredTokenException", "InvalidIdentityToken", "ServiceUnavailable", "SomethingNew"])("is inconclusive, never healthy, when a decoy ends in %s", async (name) => {
    for (const config of [assumeRole, oidc]) {
      const h = setup(config, (r) => genuine(r) || stsError(name, `secret ${FAKE_CREDS.SessionToken}`));
      const out = await h.verify(role);
      expect(out).toMatchObject({ ok: false, trust: "inconclusive" });
      expect(out.detail).toMatch(/verify again/i);
      expect(h.events.at(-1)?.data.reason).toBe("trust_inconclusive");
      assertNoCredentialLeak([out, h.events], { secrets: FAKE_SECRETS });
    }
  });
});

it("reports an accepted decoy even when another decoy was throttled", async () => {
  expect(await setup(assumeRole, (r) => genuine(r) || (r.externalId === undefined ? true : stsError("ThrottlingException"))).verify()).toMatchObject({ trust: "not_exclusive" });
});

it("sends no decoy when the genuine request fails or lands in the wrong account", async () => {
  await setup(assumeRole, () => false).verify();
  expect(sts.commandCalls(AssumeRoleCommand)).toHaveLength(1);
  sts.reset();
  sts.on(GetCallerIdentityCommand).resolves({ Account: "999999999999" });
  expect(await setup(assumeRole).verify()).toMatchObject({ ok: false, accountId: "999999999999" });
  expect(sts.commandCalls(AssumeRoleCommand)).toHaveLength(1);
});

it("sends decoys that hold no permissions, look like Zenith's own ids and are never used", async () => {
  await setup(assumeRole, () => true).verify();
  await setup(oidc, () => true).verify();
  const requests = [...sts.commandCalls(AssumeRoleCommand), ...sts.commandCalls(AssumeRoleWithWebIdentityCommand)].map((c) => c.args[0].input);
  const decoys = requests.filter((r) => r.Policy !== undefined);
  expect(requests).toHaveLength(8); // one genuine request per connection, four and two decoys
  expect(decoys).toHaveLength(6);
  for (const d of decoys) expect(d.Policy).toBe(DENY_ALL_SESSION_POLICY);
  const externalIds = sts.commandCalls(AssumeRoleCommand).map((c) => c.args[0].input.ExternalId).filter((v) => v !== undefined && v !== "zx-1234567890");
  expect(externalIds).toHaveLength(2);
  for (const v of externalIds) expect(v).toMatch(/^zenith-[0-9a-f]{32}$/);
  // Only the two genuine sessions made a call.
  expect(sts.commandCalls(GetCallerIdentityCommand)).toHaveLength(2);
});

describe("secret writer role", () => {
  it("fails the deploy check when it accepts a decoy", async () => {
    const h = setup({ ...assumeRole, secretWriterRoleArn: WRITER }, (r) => genuine(r) || r.roleArn === WRITER);
    expect(await h.verify("observe")).toMatchObject({ ok: true });
    const out = await h.verify("deploy");
    expect(out).toMatchObject({ ok: false, trust: "not_exclusive" });
    expect(out.detail).toContain("secret writer role");
  });
});

describe("deploy sessions need stored proof", () => {
  const session = (trustProven: undefined | (() => Promise<boolean>), purpose: "observe" | "deploy" | "secret.write", config: Partial<AwsConnectionConfig> = assumeRole) => {
    trustedSts(sts, ok);
    const arn = `arn:aws:secretsmanager:ap-south-1:${ACCOUNT}:secret:zenith/zenith-env1-api-key-abcdef`;
    const cap = purpose === "observe" ? "infrastructure.observe" : purpose === "deploy" ? "infrastructure.apply" : "secret.write";
    return new AwsCredentialBroker({ resolveConnection: async () => connection({}, { ...config, secretWriterRoleArn: WRITER }), trustProven, oidc: { signer, issuer: ISSUER } })
      .withSession({ connectionId: "conn_1", purpose, grant: grant({ cap, ...(purpose === "secret.write" ? { constraints: { secretResources: [arn] } } : {}) }) }, async () => "ran");
  };
  it.each(["deploy", "secret.write"] as const)("refuses %s without proof, before any STS call", async (purpose) => {
    await expect(session(async () => false, purpose)).rejects.toMatchObject({ reason: "trust_unproven", message: expect.stringMatching(/verify the connection again/i) });
    await expect(session(undefined, purpose)).rejects.toMatchObject({ reason: "trust_unproven" });
    expect(sts.calls()).toHaveLength(0);
  });
  it("allows deploy with proof, and observe without it", async () => {
    expect(await session(async () => true, "deploy")).toBe("ran");
    const never = vi.fn(async () => false);
    expect(await session(never, "observe")).toBe("ran");
    expect(never).not.toHaveBeenCalled();
  });
});
