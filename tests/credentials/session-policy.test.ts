import { describe, expect, it } from "vitest";
import { CAPABILITIES } from "@/lib/capabilities/catalog";
import {
  SESSION_POLICY_MAX_CHARS,
  SessionPolicyError,
  logGroupPrefixes,
  runtimeLogGroupPrefix,
  sessionPolicyFor,
  sessionPolicyNeedsEnvironment,
  validateSessionPolicy,
} from "@/lib/credentials/aws";
import { COMPILER_RESOURCE_ACTIONS, COMPILER_RUNTIME_ACTIONS } from "@/lib/credentials/aws/compiler-actions";
import { environmentName } from "@/lib/credentials/aws/naming";
import { logGroupNameFor } from "@/lib/providers/aws/drivers/data/cloudwatch-log-group";
import { ACCOUNT } from "./helpers";

const ctx = { accountId: ACCOUNT, region: "ap-south-1", environmentId: "env-prod1" };
const longEnv = "e".repeat(64);

const statements = (p: ReturnType<typeof sessionPolicyFor>) => (p?.Statement ?? []) as Record<string, unknown>[];
const asArray = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : [v as string]);

describe("sessionPolicyFor", () => {
  const narrowed = [
    "infrastructure.observe",
    "topology.read",
    "firewall.inspect",
    "metrics.read",
    "logs.read",
    "service.restart",
    "service.scale",
    "database.snapshot",
  ];

  it.each(narrowed)("%s: valid, ≤ 2048 compact characters even with worst-case ids and partitions", (cap) => {
    for (const c of [ctx, { ...ctx, environmentId: longEnv, region: "us-gov-west-1", partition: "aws-us-gov" as const }]) {
      const policy = sessionPolicyFor(cap, c);
      expect(policy).toBeDefined();
      const compact = validateSessionPolicy(policy);
      expect(compact.length).toBeLessThanOrEqual(SESSION_POLICY_MAX_CHARS);
      // never a blanket allow
      for (const s of statements(policy)) {
        expect(asArray(s.Action)).not.toContain("*");
        expect(s.Effect).toBe("Allow");
      }
    }
  });

  it("returns undefined for capabilities whose role policy is the control", () => {
    for (const cap of ["infrastructure.plan", "dns.modify", "database.restore"]) expect(sessionPolicyFor(cap, ctx)).toBeUndefined();
  });

  it("covers every catalog capability without throwing (narrowed or explicitly none)", () => {
    for (const cap of Object.keys(CAPABILITIES)) {
      const policy = sessionPolicyFor(cap, ctx);
      if (policy) expect(() => validateSessionPolicy(policy)).not.toThrow();
    }
  });

  it("rejects unknown capabilities", () => {
    expect(() => sessionPolicyFor("nope.nothing", ctx)).toThrow(SessionPolicyError);
  });

  it("infrastructure.observe is read-only and covers the services Zenith drives", () => {
    const actions = statements(sessionPolicyFor("infrastructure.observe", ctx)).flatMap((s) => asArray(s.Action));
    for (const a of ["ec2:Describe*", "ecs:Describe*", "rds:Describe*", "elasticloadbalancing:Describe*", "s3:GetBucket*", "tag:GetResources", "secretsmanager:DescribeSecret"]) {
      expect(actions).toContain(a);
    }
    expect(actions).not.toContain("secretsmanager:GetSecretValue");
    expect(actions.filter((a) => /:(Create|Delete|Put|Update|Modify|Run|Start|Stop|Terminate|Attach|Detach)/.test(a))).toEqual([]);
    const iam = statements(sessionPolicyFor("infrastructure.observe", ctx)).find((s) => asArray(s.Action).some((a) => a.startsWith("iam:")))!;
    expect(iam.Resource).toBe(`arn:aws:iam::${ACCOUNT}:role/zenith-*`);
  });
  it("scopes SNS/EKS metadata to this account's Zenith ARNs and leaves EBS describe read-only", () => {
    const policy = statements(sessionPolicyFor("infrastructure.observe", ctx));
    const scoped = policy.find((s) => asArray(s.Action).includes("sns:GetTopicAttributes"))!;
    expect(asArray(scoped.Resource)).toEqual([
      `arn:aws:sns:*:${ACCOUNT}:zenith-*`, `arn:aws:eks:*:${ACCOUNT}:cluster/zenith-*`,
      `arn:aws:eks:*:${ACCOUNT}:nodegroup/zenith-*/*/*`, `arn:aws:eks:*:${ACCOUNT}:addon/zenith-*/*/*`,
    ]);
    expect(asArray(scoped.Action)).toContain("eks:Describe*");
    expect(policy.flatMap((s) => asArray(s.Action))).toContain("ec2:Describe*");
  });

  it("reads image manifests from Zenith's own repositories only", () => {
    for (const cap of ["infrastructure.observe", "topology.read", "firewall.inspect"]) {
      const images = statements(sessionPolicyFor(cap, ctx)).filter((s) => asArray(s.Action).some((a) => a.startsWith("ecr:") && !/^ecr:(Describe|List)\*$/.test(a)));
      expect(images).toEqual([{ Effect: "Allow", Action: "ecr:BatchGetImage", Resource: `arn:aws:ecr:*:${ACCOUNT}:repository/zenith-*` }]);
    }
  });

  it("logs.read is limited to the environment's log-group prefixes by ARN, and by tag wherever the name alone is ambiguous", () => {
    const policy = sessionPolicyFor("logs.read", ctx)!;
    const [folder, named] = statements(policy);
    for (const s of [folder, named]) expect(asArray(s.Action)).toEqual(["logs:FilterLogEvents", "logs:GetLogEvents", "logs:StartQuery", "logs:DescribeLogStreams"]);
    const arn = (p: string) => `arn:aws:logs:ap-south-1:${ACCOUNT}:log-group:${p}*`;
    expect(folder).toMatchObject({ Resource: arn("/zenith/env-prod1/") });
    expect(folder.Condition).toBeUndefined();
    expect(named.Resource).toEqual([...logGroupPrefixes("env-prod1").slice(1), runtimeLogGroupPrefix("env-prod1")].map(arn));
    expect(JSON.stringify(named.Resource)).toContain("/aws/codebuild/zenith-env-prod1-");
    expect(named.Condition).toEqual({ StringEquals: { "aws:ResourceTag/zenith:environment": "env-prod1" } });
    // the only "*" resource is the query-result statement, which IAM cannot scope
    const wildcard = statements(policy).filter((s) => s.Resource === "*");
    expect(wildcard).toHaveLength(1);
    expect(asArray(wildcard[0].Action)).toEqual(["logs:GetQueryResults", "logs:StopQuery", "logs:DescribeQueries"]);
  });

  it("logs.read reads the runtime log groups the driver creates for this environment, and no other environment's", () => {
    const reads = ["logs:FilterLogEvents", "logs:GetLogEvents", "logs:StartQuery", "logs:DescribeLogStreams"];
    const group = (env: string, address = "log_group/web") => logGroupNameFor({ namePrefix: environmentName(env) }, address);
    const mayRead = (env: string, action: string, name: string, tag?: string) => statements(sessionPolicyFor("logs.read", { ...ctx, environmentId: env })).some((s) => {
      const condition = s.Condition as { StringEquals: Record<string, string> } | undefined;
      if (condition) expect(Object.keys(condition)).toEqual(["StringEquals"]);
      return s.Effect === "Allow" && asArray(s.Action).includes(action)
        && asArray(s.Resource).some((r) => new RegExp(`^${r.replace(/[*]/g, ".*")}$`).test(`arn:aws:logs:ap-south-1:${ACCOUNT}:log-group:${name}:log-stream:x`))
        && Object.entries(condition?.StringEquals ?? {}).every(([key, want]) => key === "aws:ResourceTag/zenith:environment" && tag === want);
    });
    expect(group("app")).toBe("/zenith/zenith-app-web");
    for (const action of reads) {
      for (const address of ["log_group/web", "log_group/api/worker", `log_group/${"x".repeat(250)}`]) expect(mayRead("app", action, group("app", address), "app"), address).toBe(true);
      // `app` is a hyphen-delimited prefix of `app-2`: the name alone cannot tell them apart, the tag does.
      expect(mayRead("app", action, group("app-2"), "app-2")).toBe(false);
      expect(mayRead("app-2", action, group("app"), "app")).toBe(false);
      expect(mayRead("app", action, group("app2"), "app2")).toBe(false);
      expect(mayRead("app", action, group("app"))).toBe(false); // untagged: not provably this environment's
      expect(mayRead("app", action, "/zenith/other-group", "app")).toBe(false);
    }
  });

  it("service.restart/scale confine UpdateService to one environment's clusters and require the environment tag", () => {
    for (const cap of ["service.restart", "service.scale"]) {
      const [s, clusters] = statements(sessionPolicyFor(cap, ctx));
      expect(clusters).toMatchObject({ Action: "ecs:DescribeClusters", Resource: `arn:aws:ecs:ap-south-1:${ACCOUNT}:cluster/zenith-env-prod1-*`, Condition: s.Condition });
      expect(asArray(s.Action)).toEqual(["ecs:UpdateService", "ecs:DescribeServices"]);
      expect(s.Resource).toBe(`arn:aws:ecs:ap-south-1:${ACCOUNT}:service/zenith-env-prod1-*/*`);
      expect(s.Condition).toEqual({ StringEquals: { "aws:ResourceTag/zenith:environment": "env-prod1" } });
    }
  });

  it("database.snapshot only touches this environment's zenith-<env>-* instances, clusters and snapshots", () => {
    const [source, snapshot, read] = statements(sessionPolicyFor("database.snapshot", ctx));
    const arn = (kind: string) => `arn:aws:rds:ap-south-1:${ACCOUNT}:${kind}:zenith-env-prod1-*`;
    expect(source).toMatchObject({ Action: ["rds:CreateDBSnapshot", "rds:CreateDBClusterSnapshot"], Resource: ["db", "cluster"].map(arn), Condition: { StringEquals: { "aws:ResourceTag/zenith:environment": "env-prod1" } } });
    expect(snapshot).toMatchObject({ Resource: ["snapshot", "cluster-snapshot"].map(arn), Condition: { StringEquals: { "aws:RequestTag/zenith:environment": "env-prod1" }, StringEqualsIfExists: { "aws:ResourceTag/zenith:environment": "env-prod1" } } });
    expect(asArray(snapshot.Action)).toEqual(["rds:CreateDBSnapshot", "rds:CreateDBClusterSnapshot", "rds:AddTagsToResource"]);
    expect(asArray(read.Action).every((a) => a.startsWith("rds:Describe"))).toBe(true);
  });

  it("environment-scoped capabilities fail closed without (or with an unsafe) environment id", () => {
    for (const cap of ["logs.read", "service.restart", "service.scale", "database.snapshot"]) {
      expect(sessionPolicyNeedsEnvironment(cap)).toBe(true);
      expect(() => sessionPolicyFor(cap, { ...ctx, environmentId: undefined })).toThrow(/environment/);
      for (const bad of ["*", "prod*", "a/b", "${aws:username}", "a b", "", "x".repeat(65), "a?b"]) {
        expect(() => sessionPolicyFor(cap, { ...ctx, environmentId: bad })).toThrow(SessionPolicyError);
      }
    }
    expect(sessionPolicyNeedsEnvironment("infrastructure.observe")).toBe(false);
    expect(() => sessionPolicyFor("infrastructure.observe", { ...ctx, environmentId: undefined })).not.toThrow();
  });
});

describe("validateSessionPolicy", () => {
  const ok = { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "s3:GetObject", Resource: "arn:aws:s3:::zenith-x/*" }] };

  it("returns the compact JSON that will be sent to STS", () => {
    expect(validateSessionPolicy(ok)).toBe(JSON.stringify(ok));
    expect(validateSessionPolicy({ ...ok, Statement: ok.Statement[0] })).toContain('"Statement"');
  });

  it("rejects Allow * on *, in every spelling", () => {
    for (const [Action, Resource] of [
      ["*", "*"],
      [["*"], "*"],
      ["*", ["arn:aws:s3:::x", "*"]],
      [["s3:GetObject", "*"], ["*"]],
      ["*:*", "*"],
    ] as const) {
      expect(() => validateSessionPolicy({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Action, Resource }] })).toThrow(
        /narrows nothing/
      );
    }
    // Deny * on * is a legitimate guard rail and Allow * on a scoped resource is not the wildcard pair.
    expect(() => validateSessionPolicy({ Version: "2012-10-17", Statement: [{ Effect: "Deny", Action: "*", Resource: "*" }] })).not.toThrow();
    expect(() =>
      validateSessionPolicy({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "*", Resource: "arn:aws:s3:::zenith-a/*" }] })
    ).not.toThrow();
  });

  it("rejects malformed structure", () => {
    const bad: unknown[] = [
      null,
      [],
      "x",
      {},
      { Version: "2008-10-17", Statement: ok.Statement },
      { Version: "2012-10-17", Statement: [] },
      { Version: "2012-10-17", Statement: [{ Effect: "Maybe", Action: "s3:Get*", Resource: "*" }] },
      { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "s3:Get*" }] },
      { Version: "2012-10-17", Statement: [{ Effect: "Allow", Resource: "*" }] },
      { Version: "2012-10-17", Statement: [{ Effect: "Allow", NotAction: "iam:*", Resource: "*" }] },
      { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "s3:Get*", NotResource: "x" }] },
      { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "s3:Get*", Resource: "*", Principal: "*" }] },
      { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "not an action", Resource: "*" }] },
      { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: 5, Resource: "*" }] },
      { Version: "2012-10-17", Statement: Array.from({ length: 21 }, () => ok.Statement[0]) },
    ];
    for (const p of bad) expect(() => validateSessionPolicy(p)).toThrow(SessionPolicyError);
  });

  it("rejects oversize policies (> 2048 compact chars) and non-Latin-1 characters", () => {
    const big = { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "s3:GetObject", Resource: Array.from({ length: 60 }, (_, i) => `arn:aws:s3:::zenith-bucket-${i}/*`) }] };
    expect(JSON.stringify(big).length).toBeGreaterThan(2048);
    expect(() => validateSessionPolicy(big)).toThrow(/2048/);
    const exactly = (n: number) => {
      const base = { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "s3:GetObject", Resource: ["r".repeat(1000), ""] }] };
      base.Statement[0].Resource[1] = "r".repeat(n - JSON.stringify(base).length);
      return base;
    };
    expect(JSON.stringify(exactly(2048)).length).toBe(2048);
    expect(() => validateSessionPolicy(exactly(2048))).not.toThrow();
    expect(() => validateSessionPolicy(exactly(2049))).toThrow(/2048/);
    expect(() => validateSessionPolicy({ ...ok, Statement: [{ ...ok.Statement[0], Resource: "arn:aws:s3:::zenith-☃" }] })).toThrow(/U\+0020/);
  });
});

/** Just enough IAM evaluation for the guard: Action and NotAction patterns, Resource "*", StringNotEquals and Null. Anything else throws. */
function allows(policy: ReturnType<typeof sessionPolicyFor>, action: string, keys: Record<string, string> = {}): boolean {
  const matching = statements(policy).filter((s) => {
    expect(s.Resource).toBe("*");
    const named = asArray(s.NotAction ?? s.Action).some((a) => new RegExp(`^${a.replace(/[*]/g, ".*")}$`, "i").test(action));
    const hit = s.NotAction === undefined ? named : !named;
    return hit && Object.entries((s.Condition ?? {}) as Record<string, Record<string, string>>).every(([op, tests]) => Object.entries(tests).every(([key, want]) => {
      if (op === "Null") return want === String(!(key in keys));
      if (op === "StringNotEquals") return keys[key] !== want; // AWS: a missing key also satisfies a negated operator
      throw new Error(`operator ${op} is not modelled`);
    }));
  });
  return matching.some((s) => s.Effect === "Allow") && !matching.some((s) => s.Effect === "Deny");
}

describe("apply and deploy sessions stay inside their environment", () => {
  const guarded = ["infrastructure.apply", "infrastructure.destroy", "deployment.deploy", "deployment.rollback", "drift.repair"];
  const RESOURCE = "aws:ResourceTag/zenith:environment", REQUEST = "aws:RequestTag/zenith:environment";
  const needed = [...new Set([COMPILER_RESOURCE_ACTIONS, COMPILER_RUNTIME_ACTIONS].flatMap((set) => JSON.stringify(set).match(/"[a-z0-9-]+:[A-Za-z]+"/g) ?? []).map((a) => a.slice(1, -1)))];
  const other = `${ctx.environmentId}-other`;

  it.each(guarded)("%s keeps every action a deploy uses, on its own and on untagged resources", (cap) => {
    const policy = sessionPolicyFor(cap, ctx);
    expect(needed.length).toBeGreaterThan(200);
    const own: Record<string, string>[] = [{}, { [RESOURCE]: ctx.environmentId! }, { [REQUEST]: ctx.environmentId! }, { [RESOURCE]: ctx.environmentId!, [REQUEST]: ctx.environmentId! }];
    for (const keys of own) {
      expect(needed.filter((action) => !allows(policy, action, keys))).toEqual([]);
    }
  });

  it.each(guarded)("%s cannot change, delete or retag another environment's resources", (cap) => {
    const policy = sessionPolicyFor(cap, ctx);
    for (const action of ["ec2:TerminateInstances", "ec2:DeleteVpc", "ec2:CreateTags", "rds:DeleteDBInstance", "rds:ModifyDBInstance", "rds:AddTagsToResource", "ecs:UpdateService", "ecs:DeleteService", "ecs:TagResource", "lambda:UpdateFunctionCode", "eks:DeleteCluster", "elasticache:DeleteReplicationGroup", "elasticloadbalancing:DeleteLoadBalancer", "secretsmanager:DeleteSecret", "sqs:DeleteQueue", "sns:DeleteTopic", "iam:PutRolePolicy", "iam:TagRole", "iam:DeleteRole", "kms:ScheduleKeyDeletion", "logs:DeleteLogGroup", "codebuild:UpdateProject", "events:PutTargets", "cloudfront:DeleteDistribution", "acm:DeleteCertificate", "ecr:DeleteRepository", "ssm:PutParameter"]) {
      expect(allows(policy, action, { [RESOURCE]: other }), action).toBe(false);
    }
    // Reading and referring to a shared network or image still works.
    for (const action of ["ec2:DescribeVpcs", "ec2:CreateSubnet", "ec2:CreateSecurityGroup", "ec2:RunInstances", "ecr:BatchGetImage", "kms:Decrypt"]) expect(allows(policy, action, { [RESOURCE]: other }), action).toBe(true);
  });

  it.each(guarded)("%s cannot create or tag anything as another environment, and needs an environment", (cap) => {
    for (const action of ["ec2:RunInstances", "rds:CreateDBInstance", "ecs:CreateService", "iam:CreateRole"]) expect(allows(sessionPolicyFor(cap, ctx), action, { [REQUEST]: other }), action).toBe(false);
    expect(() => sessionPolicyFor(cap, { ...ctx, environmentId: undefined })).toThrow(/environment/);
    expect(() => sessionPolicyFor(cap, { ...ctx, environmentId: "a*" })).toThrow(SessionPolicyError);
  });

  it.each(guarded)("%s fits AWS's session policy limit with the longest environment id", (cap) => {
    expect(validateSessionPolicy(sessionPolicyFor(cap, { ...ctx, environmentId: longEnv })).length).toBeLessThanOrEqual(SESSION_POLICY_MAX_CHARS);
  });

  it("accepts a full allow only together with a deny that narrows it", () => {
    const all = { Effect: "Allow", Action: "*", Resource: "*" };
    const deny = { Effect: "Deny", Action: ["ec2:Delete*"], Resource: "*" };
    expect(() => validateSessionPolicy({ Version: "2012-10-17", Statement: [all, { ...deny, Condition: { StringNotEquals: { [RESOURCE]: "e" } } }] })).not.toThrow();
    expect(() => validateSessionPolicy({ Version: "2012-10-17", Statement: [all] })).toThrow(/narrows nothing/);
    expect(() => validateSessionPolicy({ Version: "2012-10-17", Statement: [all, { Effect: "Deny", Resource: "*" }] })).toThrow(SessionPolicyError);
    expect(() => validateSessionPolicy({ Version: "2012-10-17", Statement: [all, { Effect: "Deny", NotAction: ["ec2:Describe*"], Resource: "*" }] })).not.toThrow();
    expect(() => validateSessionPolicy({ Version: "2012-10-17", Statement: [all, { Effect: "Deny", NotAction: ["not an action"], Resource: "*" }] })).toThrow(/invalid Action/);
  });
});
