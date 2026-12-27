/**
 * What the budget's deny action takes away from Zenith's deploy role, evaluated offline from the two real policy sources.
 * It is not evidence that AWS attaches the policy or how fast.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TEMPLATE_PATH } from "../../deploy/aws/tools/generate-tofu-policies";
import { COMPILER_RESOURCE_ACTIONS } from "@/lib/credentials/aws/compiler-actions";
import { resolveTofuBinary } from "@/lib/tofu/binary";
import { asList, iamGlob, loadTemplate, makeEvaluator, resolveResource, statementsOf, type Statement } from "../credentials/cfn";

const MODULE = path.resolve(__dirname, "../../deploy/aws-guardrails");
const deny = JSON.parse(fs.readFileSync(path.join(MODULE, "spend-stop-policy.json"), "utf8")) as { Statement: Statement[] };
const template = loadTemplate(TEMPLATE_PATH);
const ev = makeEvaluator(template, { params: { ZenithIssuerHost: "zenith.example.test", ZenithOidcSubject: "zenith:ws:w:conn:c" } });
const deployStatements = Object.entries(template.Resources).filter(([id, r]) => r.Type === "AWS::IAM::ManagedPolicy" && id.startsWith("Deploy"))
  .flatMap(([id]) => statementsOf(resolveResource(template, ev, id)!.PolicyDocument));
const granted = [...new Set(deployStatements.filter((s) => s.Effect === "Allow").flatMap((s) => asList(s.Action)))].sort();
/** The statement has no condition and covers every resource, so a match on the action is the whole decision. */
const denied = (action: string): boolean => deny.Statement.some((s) => asList(s.Action).some((p) => iamGlob(p.toLowerCase(), action.toLowerCase())));
const compiled = [...new Set(Object.values(COMPILER_RESOURCE_ACTIONS).flat())];
const ENDS = /^[a-z0-9-]+:(Delete|Terminate|Stop|Detach|Release|Deregister|Revoke|Remove|Disassociate|Untag|Disable|Schedule|Unsubscribe|Cancel|Decrease)/;

describe("the spend-stop policy", () => {
  it("is one unconditional deny, so there is nothing to get around and nothing it grants", () => {
    expect(deny.Statement).toHaveLength(1);
    expect(deny.Statement[0]).toMatchObject({ Effect: "Deny", Resource: "*" });
    expect(Object.keys(deny.Statement[0]).sort()).toEqual(["Action", "Effect", "Resource", "Sid"]);
    expect(fs.statSync(path.join(MODULE, "spend-stop-policy.json")).size).toBeLessThan(6144);
  });

  it("leaves every action that ends, detaches or removes something", () => {
    const ending = [...new Set([...granted, ...compiled])].filter((a) => ENDS.test(a));
    expect(ending.length).toBeGreaterThan(80);
    expect(ending.filter(denied)).toEqual([]);
  });

  it("leaves what teardown needs before a delete: final snapshots, protection off, scale to zero, state", () => {
    for (const a of ["rds:ModifyDBInstance", "rds:CreateDBSnapshot", "elasticache:CreateSnapshot", "elasticloadbalancing:ModifyLoadBalancerAttributes", "ecs:UpdateService", "ecs:StopTask", "autoscaling:UpdateAutoScalingGroup", "s3:PutObject", "s3:GetObject", "s3:DeleteObject", "iam:PassRole"]) {
      expect(granted, a).toContain(a);
      expect(denied(a), a).toBe(false);
    }
  });

  it("leaves what a rollback of a service, function, route or setting needs", () => {
    for (const a of ["ecs:RegisterTaskDefinition", "ecs:UpdateService", "lambda:UpdateFunctionCode", "lambda:UpdateFunctionConfiguration", "lambda:PublishVersion", "lambda:UpdateAlias", "elasticloadbalancing:ModifyListener", "elasticloadbalancing:ModifyRule", "elasticloadbalancing:CreateTargetGroup",
      "elasticloadbalancing:RegisterTargets", "ec2:AuthorizeSecurityGroupIngress", "ssm:PutParameter", "cloudfront:UpdateDistribution", "events:PutRule"]) {
      expect(granted, a).toContain(a);
      expect(denied(a), a).toBe(false);
    }
  });

  it("denies every new resource that is billed for existing or running", () => {
    for (const a of ["ecs:CreateService", "ecs:RunTask", "ec2:RunInstances", "ec2:StartInstances", "ec2:CreateNatGateway", "ec2:AllocateAddress", "ec2:CreateVolume", "ec2:CreateVpcEndpoint", "rds:CreateDBInstance", "rds:CreateDBCluster", "rds:CreateDBInstanceReadReplica", "rds:StartDBInstance", "rds:RestoreDBInstanceFromDBSnapshot",
      "elasticache:CreateReplicationGroup", "elasticache:CreateCacheCluster", "elasticache:IncreaseReplicaCount", "elasticloadbalancing:CreateLoadBalancer", "eks:CreateCluster", "eks:CreateNodegroup", "autoscaling:CreateAutoScalingGroup", "codebuild:StartBuild", "cloudfront:CreateDistributionWithTags", "kms:CreateKey", "lambda:CreateFunction"]) {
      expect(granted, a).toContain(a);
      expect(denied(a), a).toBe(true);
    }
  });

  it("makes a decision about every creating action the deploy role has", () => {
    const creating = granted.filter((a) => /^[a-z0-9-]+:(Create|Run|Start|Restore|Allocate|Request|Increase|Import|Register|Publish)/.test(a) && !denied(a));
    // Free, or needed by teardown or rollback. A new permission must be added here or to the policy.
    expect(creating).toEqual([
      "acm:RequestCertificate", "autoscaling:CreateOrUpdateTags", "autoscaling:StartInstanceRefresh", "cloudfront:CreateOriginAccessControl", "ec2:CreateEgressOnlyInternetGateway",
      "ec2:CreateInternetGateway", "ec2:CreateLaunchTemplate", "ec2:CreateLaunchTemplateVersion", "ec2:CreateNetworkAcl", "ec2:CreateNetworkAclEntry",
      "ec2:CreateRoute", "ec2:CreateRouteTable", "ec2:CreateSecurityGroup", "ec2:CreateSubnet", "ec2:CreateTags",
      "ec2:CreateVpc", "ecs:RegisterTaskDefinition", "elasticache:CreateCacheParameterGroup", "elasticache:CreateCacheSubnetGroup", "elasticache:CreateSnapshot",
      "elasticache:CreateUser", "elasticache:CreateUserGroup", "elasticloadbalancing:CreateListener", "elasticloadbalancing:CreateRule", "elasticloadbalancing:CreateTargetGroup",
      "elasticloadbalancing:RegisterTargets", "iam:CreateInstanceProfile", "iam:CreateRole", "iam:CreateServiceLinkedRole", "kms:CreateGrant",
      "lambda:CreateAlias", "lambda:PublishVersion", "logs:CreateLogGroup", "rds:CreateDBClusterParameterGroup", "rds:CreateDBClusterSnapshot",
      "rds:CreateDBParameterGroup", "rds:CreateDBSnapshot", "rds:CreateDBSubnetGroup", "rds:CreateOptionGroup",
    ]);
  });
});

/** Same switch as the other real OpenTofu suites: the first run downloads the provider, and no AWS account is used. */
const tofu = (() => { try { const bin = resolveTofuBinary(); return spawnSync(bin, ["version"], { stdio: "ignore" }).status === 0 ? bin : undefined; } catch { return undefined; } })();
describe.skipIf(process.env.ZENITH_TEST_TOFU_NETWORK !== "1" || !tofu)("deploy/aws-guardrails validates against the real aws provider schema (network)", () => {
  it("validates, and its mocked plans hold", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zenith-guardrails-"));
    try {
      fs.cpSync(MODULE, dir, { recursive: true, filter: (f) => !f.includes(".terraform") });
      const run = (...args: string[]) => { const r = spawnSync(tofu!, args, { cwd: dir, encoding: "utf8", timeout: 240_000 }); expect(r.status, r.stderr).toBe(0); return r.stdout; };
      run("init", "-backend=false", "-input=false");
      expect(run("validate", "-no-color")).toContain("valid");
      expect(run("test", "-no-color")).toMatch(/Success!/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }, 300_000);
});
