/** Mocked IAM over the real bootstrap template: what counts as enough, too little and too much. Not proof of live authorization. */
import { GetPolicyCommand } from "@aws-sdk/client-iam";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it } from "vitest";
import { checkDeployPermissions, deployPermissionProblem, type DeployPermissionReport } from "@/lib/credentials/aws/deploy-permissions";
import type { AwsConnectionConfig, AwsSession } from "@/lib/credentials/types";
import { bootstrapIam, IAMClient, iamError, serveIam, type Doc, type IamModel } from "./iam-model";

const ACCOUNT = "123456789012";
const role = (name: string) => `arn:aws:iam::${ACCOUNT}:role/${name}`;
const policy = (name: string) => `arn:aws:iam::${ACCOUNT}:policy/${name}`;
const configFor = (suffix: string, over: Partial<AwsConnectionConfig> = {}): AwsConnectionConfig => ({
  provider: "aws", mode: "aws_assume_role", externalId: "zx-1234567890", accountId: ACCOUNT, region: "us-east-1", bootstrapNameSuffix: suffix,
  observeRoleArn: role(`ZenithObserveRole${suffix}`), deployRoleArn: role(`ZenithDeployRole${suffix}`), secretWriterRoleArn: role(`ZenithSecretWriterRole${suffix}`), ...over,
});
const config = configFor("-ab12");
const session = (c = config): AwsSession => ({ provider: "aws", accountId: c.accountId, region: c.region, expiresAt: "2099-01-01T00:00:00Z", transport: "direct", childProcessEnv: () => ({}), client: (ctor) => new ctor({ region: c.region }) });

const iam = mockClient(IAMClient);
let model: IamModel;
beforeEach(() => { iam.reset(); model = bootstrapIam(config); serveIam(iam, model); });
const check = () => checkDeployPermissions(session(), config);
const codes = (r: DeployPermissionReport) => r.excessive.map((f) => f.code);
const statements = (name: string) => model.policies[policy(`${name}-ab12`)].Statement;
const allow = (Action: unknown, extra: object = {}): Doc => ({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Action, Resource: "*", ...extra }] });

describe("the shipped bootstrap", () => {
  it.each(["", "-ab12"])("has everything a deploy needs and nothing excessive (suffix %j)", async (suffix) => {
    const c = configFor(suffix);
    iam.reset(); serveIam(iam, bootstrapIam(c));
    const r = await checkDeployPermissions(session(c), c);
    expect(r).toMatchObject({ outcome: "passed", missing: [], excessive: [], environments: ["*"], policyVersion: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) });
    expect(Object.values(r.boundaries)).toEqual(Array(6).fill("present"));
    // Off by default, so reported but not a fault.
    expect(new Set(r.optional.flatMap((o) => o.via))).toEqual(new Set(["aws_route53_record", "aws_iam_openid_connect_provider", "runtime:state_backend"]));
    expect(deployPermissionProblem(r)).toBeUndefined();
  });

  it("grants DNS changes once a hosted zone is listed, and state key use once a key is set", async () => {
    const key = `arn:aws:kms:us-east-1:${ACCOUNT}:key/11111111-2222-3333-4444-555555555555`;
    const c = { ...config, stateKmsKeyArn: key };
    iam.reset(); serveIam(iam, bootstrapIam(c, { Route53HostedZoneArns: ["arn:aws:route53:::hostedzone/Z0123456789ABC"], StateBucketKmsKeyArn: key }));
    const r = await checkDeployPermissions(session(c), c);
    expect(r.outcome).toBe("passed");
    expect(new Set(r.optional.flatMap((o) => o.via))).toEqual(new Set(["aws_iam_openid_connect_provider"]));
    // A connection that names a key while the stack does not use it cannot read its state.
    iam.reset(); serveIam(iam, bootstrapIam(c));
    expect((await checkDeployPermissions(session(c), c)).missing.map((m) => m.action)).toEqual(["kms:Decrypt", "kms:GenerateDataKey"]);
  });

  it("changes its policy version when any document changes", async () => {
    const before = (await check()).policyVersion;
    expect((await check()).policyVersion).toBe(before);
    model.roles[config.deployRoleArn].trust.Statement[0].Sid = "Renamed";
    expect((await check()).policyVersion).not.toBe(before);
  });
});

describe("too little", () => {
  it("names a removed action and what needs it", async () => {
    for (const s of statements("ZenithDeployCompute")) if (Array.isArray(s.Action)) s.Action = s.Action.filter((a) => a !== "ecs:UpdateService");
    const r = await check();
    expect(r).toMatchObject({ outcome: "failed", missing: [{ action: "ecs:UpdateService", via: ["aws_ecs_service"] }] });
    expect(deployPermissionProblem(r)).toMatch(/Not allowed: ecs:UpdateService.*Update your Zenith bootstrap stack/);
  });

  it("does not count an Allow whose condition Zenith may not meet", async () => {
    const s = statements("ZenithDeployCompute").find((x) => x.Sid === "EcsTaskDefinitionRevisions")!;
    s.Condition = { IpAddress: { "aws:SourceIp": "203.0.113.0/24" } };
    expect((await check()).missing.map((m) => m.action)).toEqual(["ecs:DeregisterTaskDefinition", "ecs:RegisterTaskDefinition"]);
  });

  it.each([["an unconditional Deny", {}], ["a region lock", { Condition: { StringNotEquals: { "aws:RequestedRegion": "eu-west-1" } } }]])("counts %s against the action", async (_name, extra) => {
    model.roles[config.deployRoleArn].inline.Guard = { Version: "2012-10-17", Statement: [{ Effect: "Deny", Action: "rds:*", Resource: "*", ...extra }] };
    const r = await check();
    expect(r.outcome).toBe("failed");
    expect(r.missing.every((m) => m.action.startsWith("rds:"))).toBe(true);
    expect(r.missing.length).toBeGreaterThan(5);
  });

  it("finds a detached policy, including one on the second page", async () => {
    const deploy = model.roles[config.deployRoleArn];
    expect(deploy.attached.at(-1)).toBe(policy("ZenithDeployIam-ab12"));
    deploy.attached = deploy.attached.slice(0, -1);
    expect((await check()).missing.map((m) => m.action)).toContain("iam:CreateRole");
  });

  it("reports missing and altered workload boundaries", async () => {
    delete model.policies[policy("ZenithAppBoundary-ab12")];
    model.policies[policy("ZenithBuildBoundary-ab12")] = allow("*");
    const r = await check();
    expect(r).toMatchObject({ outcome: "failed", boundaries: { app: "missing", build: "unexpected", machine: "present" } });
    expect(deployPermissionProblem(r)).toMatch(/ZenithAppBoundary, ZenithBuildBoundary/);
  });
});

describe("too much", () => {
  it.each<[string, () => void, string, RegExp]>([
    ["everything", () => { model.roles[config.deployRoleArn].inline.Extra = allow("*"); }, "whole_service", /every action in AWS/],
    ["a whole service", () => { model.roles[config.deployRoleArn].inline.Extra = allow("ec2:*"); }, "whole_service", /every action in ec2/],
    ["reading secret values", () => { model.roles[config.deployRoleArn].inline.Extra = allow("secretsmanager:Get*"); }, "forbidden_action", /secretsmanager:GetSecretValue/],
    ["creating users", () => { statements("ZenithDeployIam").push(allow(["iam:CreateUser"]).Statement[0]); }, "forbidden_action", /iam:CreateUser/],
    ["NotAction", () => { model.roles[config.deployRoleArn].inline.Extra = { Version: "2012-10-17", Statement: [{ Effect: "Allow", NotAction: "iam:*", Resource: "*" }] }; }, "broad_statement", /NotAction/],
    ["roles without a boundary", () => { for (const s of statements("ZenithDeployIam")) if (s.Action === "iam:CreateRole") delete s.Condition; }, "role_without_boundary", /iam:CreateRole without Zenith's permissions boundary/],
    ["a foreign boundary", () => { for (const s of statements("ZenithDeployIam")) if (s.Action === "iam:CreateRole") s.Condition = { StringEquals: { "iam:PermissionsBoundary": policy("Loose") } }; }, "role_without_boundary", /iam:CreateRole/],
    ["passing any role", () => { for (const s of statements("ZenithDeployIam")) if (s.Action === "iam:PassRole") s.Resource = "*"; }, "pass_any_role", /not named zenith-/],
    ["an attached administrator policy", () => { model.roles[config.deployRoleArn].attached.push("arn:aws:iam::aws:policy/AdministratorAccess"); }, "unknown_policy", /AdministratorAccess/],
    ["another connection's policy", () => { model.roles[config.deployRoleArn].attached.push(policy("ZenithDeployData-other")); }, "unknown_policy", /ZenithDeployData-other/],
    ["a sensitive action nothing uses", () => { model.roles[config.deployRoleArn].inline.Extra = allow("kms:DisableKey"); }, "unneeded_sensitive_action", /kms:DisableKey/],
  ])("reports %s", async (_name, change, code, message) => {
    change();
    const r = await check();
    expect(r.outcome).toBe("failed");
    expect(codes(r)).toContain(code);
    expect(deployPermissionProblem(r)).toMatch(message);
  });

  it.each([["observe", config.observeRoleArn], ["deploy", config.deployRoleArn], ["secret writer", config.secretWriterRoleArn!]])("reports a wildcard principal on the %s role even when it checks the external ID", async (_name, arn) => {
    for (const Principal of ["*", { AWS: "*" }, { AWS: ["arn:aws:iam::999999999999:root", "*"] }]) {
      model.roles[arn].trust.Statement[0].Principal = Principal;
      const r = await check();
      expect(r).toMatchObject({ outcome: "failed", excessive: [{ code: "wildcard_principal", subject: arn.split("/")[1] }] });
    }
  });
});

describe("cannot tell", () => {
  it.each([["AccessDenied", "access_denied", /Update your Zenith bootstrap stack/], ["ThrottlingException", "unavailable", /verify again/], ["ExpiredToken", "unavailable", /verify again/], ["TimeoutError", "unavailable", /verify again/]])("is inconclusive on %s", async (name, unreadable, message) => {
    model.errors.GetRoleCommand = iamError(name);
    const r = await check();
    expect(r).toMatchObject({ outcome: "inconclusive", unreadable, missing: [], excessive: [] });
    expect(deployPermissionProblem(r)).toMatch(message);
  });

  it("is inconclusive when only the boundaries cannot be read", async () => {
    const boundary = policy("ZenithAppBoundary-ab12");
    iam.on(GetPolicyCommand, { PolicyArn: boundary }).rejects(iamError("AccessDenied"));
    expect(await check()).toMatchObject({ outcome: "inconclusive", boundaries: { app: "unreadable" } });
  });

  it("is inconclusive when the customer capped the deploy role with their own boundary", async () => {
    model.roles[config.deployRoleArn].boundary = policy("CompanyCap");
    const r = await check();
    expect(r).toMatchObject({ outcome: "inconclusive", cappedBy: policy("CompanyCap") });
    expect(deployPermissionProblem(r)).toMatch(/CompanyCap/);
  });

  it("is inconclusive on a malformed document", async () => {
    model.policies[policy("ZenithDeployData-ab12")] = { Version: "2012-10-17" } as Doc;
    expect(await check()).toMatchObject({ outcome: "inconclusive", unreadable: "malformed" });
  });
});
