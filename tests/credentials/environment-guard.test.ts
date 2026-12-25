/**
 * The apply and deploy session policy, for calls that change something another environment already owns. The deploy role
 * is the shipped CloudFormation one and the judge is the offline IAM evaluator. Policy text only; no AWS account.
 */
import { describe, expect, it } from "vitest";
import { sessionPolicyFor } from "@/lib/credentials/aws/session-policy";
import { TAG_ENVIRONMENT } from "@/lib/credentials/aws/naming";
import { bootstrapRoles } from "../adversarial/isolation/applied-account";
import { authorize, type Context } from "../adversarial/isolation/iam-evaluator";
import { statementsOf } from "./cfn";

const ACCOUNT = "123456789012", REGION = "us-east-1";
const RESOURCE = `aws:ResourceTag/${TAG_ENVIRONMENT}`, REQUEST = `aws:RequestTag/${TAG_ENVIRONMENT}`;
const GUARDED = ["infrastructure.apply", "infrastructure.destroy", "deployment.deploy", "deployment.rollback", "drift.repair"];
const list = (v: unknown): string[] => (Array.isArray(v) ? v : [v]) as string[];

/** The session policy alone, under a role that allows everything: what the guard itself stops. */
function allows(capability: string, action: string, keys: Context): boolean {
  const session = statementsOf(sessionPolicyFor(capability, { accountId: ACCOUNT, region: REGION, environmentId: "env_a" })!);
  return authorize({ arn: `arn:aws:iam::${ACCOUNT}:role/ZenithDeployRole`, identity: [{ Effect: "Allow", Action: "*", Resource: "*" }], session },
    { action, resource: "arn:aws:any:::thing", resourceAccount: ACCOUNT, context: { [RESOURCE]: null, [REQUEST]: null, ...keys } }).allowed;
}

// None of these creates a resource or attaches one to a shared parent, which are the exceptions the policy documents.
const CHANGES = [
  "ec2:AuthorizeSecurityGroupIngress", "ec2:RevokeSecurityGroupIngress", "ec2:ModifySecurityGroupRules", "ec2:ReplaceRoute", "ec2:DisassociateRouteTable",
  "ec2:DetachInternetGateway", "ec2:ReleaseAddress", "ec2:DetachVolume", "codebuild:StartBuild", "elasticache:DecreaseReplicaCount",
  "elasticloadbalancing:RemoveListenerCertificates", "iam:RemoveRoleFromInstanceProfile",
];

describe("a session for one environment, on a resource tagged for another", () => {
  it.each(GUARDED)("%s cannot change it", (capability) => {
    expect(CHANGES.filter((action) => !allows(capability, action, { [RESOURCE]: "env_a" }))).toEqual([]); // its own stays usable
    expect(CHANGES.filter((action) => allows(capability, action, { [RESOURCE]: "env_b" }))).toEqual([]);
  });
});

/**
 * The written exceptions: everything the deploy role allows that is not a metadata read and that a session may still
 * call on another environment's resource. Each creates something new inside a VPC that environments may share.
 * Adding one here is a decision about every environment in the account.
 */
const EXCEPTIONS = [
  "ec2:CreateFlowLogs", "ec2:CreateNatGateway", "ec2:CreateNetworkAcl", "ec2:CreateRouteTable", "ec2:CreateSecurityGroup", "ec2:CreateSubnet",
  "ec2:CreateVpcEndpoint", "ec2:RunInstances",
];
const METADATA_READ = /^[a-z0-9-]+:(Describe|List|Get|BatchGet)/;
/** Reads that return contents or settings, not metadata: refused on another environment's resource. */
const CONTENT_READS = [
  "codebuild:BatchGetBuildBatches", "codebuild:BatchGetBuilds", "codebuild:BatchGetProjects", "lambda:GetAlias", "lambda:GetFunction",
  "lambda:GetFunctionCodeSigningConfig", "lambda:GetFunctionConfiguration", "lambda:GetPolicy", "logs:GetLogEvents", "logs:GetQueryResults",
  "s3:GetObject", "s3:GetObjectVersion", "ssm:GetParameter", "ssm:GetParameters",
];

describe("every action the shipped deploy role allows", () => {
  const role = bootstrapRoles({ workspaceId: "ws", environmentId: "env_a", accountId: ACCOUNT, region: REGION, host: "a.example" }).deploy;
  const allowed = role.identity.filter((s) => s.Effect === "Allow");
  // `ec2:Describe*` stands for the actions it matches: a concrete name under it is what a request carries.
  const actions = [...new Set(allowed.flatMap((s) => list(s.Action)))].map((a) => a.replace(/\*$/, "Anything")).sort();

  it("is written as an action, so this list is complete", () => {
    expect(allowed.filter((s) => s.Action === undefined || s.NotAction !== undefined)).toEqual([]);
    expect(actions.filter((a) => /[*?]/.test(a))).toEqual([]);
    expect(actions.length).toBeGreaterThan(300);
  });

  it.each(GUARDED)("%s: is refused on another environment's resource, unless it reads metadata or is a written exception", (capability) => {
    const onOthers = actions.filter((action) => allows(capability, action, { [RESOURCE]: "env_b" }));
    expect(onOthers.filter((action) => !METADATA_READ.test(action))).toEqual(EXCEPTIONS);
    expect(CONTENT_READS.filter((action) => !actions.includes(action))).toEqual([]);
    expect(onOthers.filter((action) => CONTENT_READS.includes(action))).toEqual([]);
  });

  it.each(GUARDED)("%s: stays usable on the environment's own and on untagged resources", (capability) => {
    for (const keys of [{}, { [RESOURCE]: "env_a" }, { [REQUEST]: "env_a" }] as Context[]) expect(actions.filter((action) => !allows(capability, action, keys))).toEqual([]);
  });

  it.each(GUARDED)("%s: refuses an action nobody has listed yet", (capability) => {
    for (const action of ["ec2:SomeFutureChange", "newservice:DoSomething"]) {
      expect(allows(capability, action, { [RESOURCE]: "env_b" }), action).toBe(false);
      expect(allows(capability, action, { [RESOURCE]: "env_a" }), action).toBe(true);
    }
  });
});
