/**
 * Two workspaces in one modelled account. Every call is authorized by the session policy this code sends to STS and by the
 * operator role policies in `deploy/managed-aws/policies`. No AWS account is involved.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { DeleteRuleCommand, ElasticLoadBalancingV2Client, ModifyRuleCommand } from "@aws-sdk/client-elastic-load-balancing-v2";
import { DescribeServicesCommand, ECSClient, ListTasksCommand, RegisterTaskDefinitionCommand, StopTaskCommand } from "@aws-sdk/client-ecs";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { validateSessionPolicy } from "@/lib/credentials/aws/policy";
import { assertServiceSpec, effectiveUser, readServing, writeManagedSecret } from "@/lib/managed-aws/environment";
import { MANAGED_STEPS, managedArns, managedSessionPolicy, managedSessionPolicyJson, STEP_CAPABILITIES } from "@/lib/managed-aws/policies";
import { storeManagedSource } from "@/lib/managed-aws/build/launch";
import { deployManagedEnvironment } from "@/lib/managed-aws/deploy";
import { ensureRoute, managedHost, removeRoute } from "@/lib/managed-aws/ingress";
import { teardownEnvironment } from "@/lib/managed-aws/teardown";
import { createHash } from "node:crypto";
import { FakeAccount } from "./_support/account";
import { A, B, bindingFor, operatorPolicies, targetFor } from "./_support/config";
import { decide } from "./_support/iam";
import { deployAll, grantFor, imageOf, open, sessionsFor, specOf, world, type World } from "./_support/run";
import { reviewedTargetOf } from "@/lib/managed-aws/target";

const BUILD = `b${"1".repeat(32)}`;
const steps = MANAGED_STEPS.map(s => [s] as const);
let account: FakeAccount, w: World;
beforeEach(() => { account = new FakeAccount(); w = world(A, B); });

describe("session policies", () => {
  it.each(steps)("%s fits the STS limit and names only its own environment", step => {
    const a = managedSessionPolicyJson(targetFor(A), step, BUILD);
    expect(a.length).toBeLessThanOrEqual(2048);
    expect(a).not.toContain(targetFor(B).names.key);
    expect(a).toContain(targetFor(A).names.key);
    expect(() => validateSessionPolicy(managedSessionPolicy(targetFor(A), step, BUILD))).not.toThrow();
  });
  it("need a real build id for build output", () => {
    for (const id of [undefined, "", "*", "b1", `${BUILD}/../x`]) expect(() => managedSessionPolicyJson(targetFor(A), "build.publish", id)).toThrow("build id");
  });

  /** Every scoped resource of B (the network, listener and bucket are shared, so only B's part of them), with the tags and context B's own calls would carry. */
  const theirs = () => {
    const b = managedArns(targetFor(B)), key = targetFor(B).names.key;
    const one = (s: string) => s.replace(/\*/g, "x1");
    const tags = { "aws:ResourceTag/zenith:key": key, "aws:RequestTag/zenith:key": key, "ecs:cluster": b.cluster, "iam:PassedToService": "ecs-tasks.amazonaws.com", "iam:PermissionsBoundary": targetFor(B).config.runBoundaryArn, "ec2:CreateAction": "CreateSecurityGroup", "s3:prefix": targetFor(B).names.buildPrefix };
    const resources = [b.cluster, b.service, one(b.tasks), one(b.appTaskDefinitions), one(b.buildTaskDefinitions), b.runRole, b.buildRole, b.repository, ...b.logGroups, ...b.logGroups.map(g => `${g}:log-stream:x`), one(b.secrets), one(b.targetGroups), one(b.listenerRules), one(b.securityGroups), targetFor(B).config.httpsListenerArn, b.bucket, `${b.objects}source/x`, `${b.objects}${BUILD}/image.tar`];
    return { tags, resources };
  };
  const actions = [...new Set(MANAGED_STEPS.flatMap(s => managedSessionPolicy(targetFor(A), s, BUILD).Statement.flatMap(x => x.Action as string | string[])))];
  const unscoped = ["ecs:DescribeTaskDefinition", "ecs:ListTaskDefinitions", "ecs:DeregisterTaskDefinition", "ec2:DescribeSecurityGroups", "ec2:DescribeSecurityGroupRules", "ec2:DescribeNetworkInterfaces", "elasticloadbalancing:DescribeTargetGroups", "elasticloadbalancing:DescribeTargetHealth", "elasticloadbalancing:DescribeRules", "elasticloadbalancing:DescribeTags", "logs:DescribeLogGroups", "secretsmanager:ListSecrets"];

  it.each(steps)("%s cannot act on any resource of another workspace", step => {
    const { tags, resources } = theirs();
    for (const action of actions) for (const resource of resources) {
      const verdict = decide([managedSessionPolicy(targetFor(A), step, BUILD) as never], { action, resource, context: tags });
      if (verdict === "allow") expect(unscoped, `${step} ${action} ${resource}`).toContain(action);
    }
  });
  it("the operator role alone also keeps a session tagged for A away from B", () => {
    const { tags, resources } = theirs(), role = [operatorPolicies("operator-workload"), operatorPolicies("operator-platform")];
    const context = { ...tags, "aws:PrincipalTag/zenith:key": targetFor(A).names.key };
    let checked = 0;
    for (const action of actions) for (const resource of resources) {
      checked++;
      if (decide(role, { action, resource, context }) === "allow") expect(unscoped, `${action} ${resource}`).toContain(action);
    }
    expect(checked).toBeGreaterThan(1000);
  });
  it("the operator role alone does nothing without an environment tag", () => {
    const role = [operatorPolicies("operator-workload"), operatorPolicies("operator-platform")];
    for (const tag of [undefined, "", "zmt-short", "other"]) for (const action of [...actions, "ecs:DescribeTaskDefinition"]) {
      expect(decide(role, { action, resource: "*", context: { "aws:PrincipalTag/zenith:key": tag } }), `${tag} ${action}`).toBe("deny");
    }
  });
  it("the only unscoped write is confined to teardown", () => {
    const writes = unscoped.filter(a => !/:(Describe|List)/.test(a));
    expect(writes).toEqual(["ecs:DeregisterTaskDefinition"]);
    for (const s of MANAGED_STEPS) if (!s.startsWith("teardown.")) expect(managedSessionPolicyJson(targetFor(A), s, BUILD)).not.toContain(writes[0]);
  });
  it("an execution role inside its boundary reaches its own environment only", () => {
    const a = managedArns(targetFor(A)), b = managedArns(targetFor(B)), context = { "aws:PrincipalTag/zenith:key": targetFor(A).names.key };
    const run = (action: string, resource: string) => decide([operatorPolicies("run-boundary")], { action, resource, context });
    expect(run("secretsmanager:GetSecretValue", a.secrets.replace("*", "DB-x"))).toBe("allow");
    expect(run("secretsmanager:GetSecretValue", b.secrets.replace("*", "DB-x"))).toBe("deny");
    expect(run("ecr:BatchGetImage", b.repository)).toBe("deny");
    const build = (action: string, resource: string) => decide([operatorPolicies("build-boundary")], { action, resource, context });
    expect(build("logs:PutLogEvents", `${a.logGroups[1]}:log-stream:x`)).toBe("allow");
    for (const [action, resource] of [["secretsmanager:GetSecretValue", a.secrets.replace("*", "DB-x")], ["ecr:PutImage", a.repository], ["ecr:BatchGetImage", a.repository], ["s3:GetObject", `${a.objects}source/x`], ["logs:PutLogEvents", `${a.logGroups[0]}:log-stream:x`]]) expect(build(action, resource)).toBe("deny");
  });
});

describe("opening a session", () => {
  const refused = async (p: Promise<unknown>, message: string) => { await expect(p).rejects.toThrow(message); expect(account.assumed).toHaveLength(0); };
  it("refuses while the mode is off or incomplete, before any AWS call", async () => {
    w.config = { state: "off" }; await refused(open(account, w, A), "not available yet");
    w.config = { state: "incomplete", problems: ["x"] }; await refused(open(account, w, A), "not fully configured");
  });
  it("refuses a missing, changed, draining or released binding", async () => {
    for (const over of [{ bindingVersion: 2 }, { targetDigest: "0".repeat(64) }, { state: "draining" as const }, { state: "released" as const }]) { w.bindings.set(A.environmentId, bindingFor(A, over)); await refused(open(account, w, A), "refused"); }
    w.bindings.delete(A.environmentId); await refused(open(account, w, A), "binding_unavailable");
  });
  it("refuses a grant that is expired or belongs elsewhere", async () => {
    for (const over of [{ exp: 1 }, { ws: B.workspaceId }, { env: B.environmentId }, { proj: "proj_x" }, { op: "" }]) await refused(open(account, w, A, "deployment.deploy", over), "grant");
    await refused(sessionsFor(account, w).open({ grant: grantFor(A), scope: B, reviewed: reviewedTargetOf(bindingFor(B)) }), "grant");
  });
  it("refuses a step the operation's capability does not cover", async () => {
    const op = await open(account, w, A, "logs.read");
    for (const s of MANAGED_STEPS.filter(x => !STEP_CAPABILITIES[x].includes("logs.read"))) await expect(op.step(s, async () => "ran", { buildId: BUILD })).rejects.toThrow("may not run");
    expect(account.assumed).toHaveLength(0);
  });
  it("checks the binding again before every step", async () => {
    const op = await open(account, w, A);
    await op.step("observe", async () => undefined);
    w.bindings.set(A.environmentId, bindingFor(A, { state: "draining" }));
    await expect(op.step("observe", async () => "ran")).rejects.toThrow("refused");
    expect(account.assumed).toHaveLength(1);
  });
  it("sends the environment key as a session tag, and ends the session with the step", async () => {
    const op = await open(account, w, A);
    let kept: { client: (c: typeof ECSClient) => ECSClient } | undefined;
    await op.step("observe", async s => { kept = s as never; });
    expect(account.assumed[0].Tags).toContainEqual({ Key: "zenith:key", Value: op.target.names.key });
    expect(account.assumed[0].ExternalId).toBe("operator-external-id-0001");
    await expect(kept!.client(ECSClient).send(new ListTasksCommand({ cluster: op.target.names.cluster }))).rejects.toThrow("SessionRevoked");
    expect(w.events).toHaveLength(1);
    expect(JSON.stringify(w.events)).not.toContain("secret");
  });
  it("does not use a session it could not record, or one from another account", async () => {
    w.emitFails = true;
    await expect((await open(account, w, A)).step("observe", async () => "ran")).rejects.toThrow("could not be recorded");
    w.emitFails = false;
    const sts = account.sts;
    account.sts = r => ({ ...sts(r), send: (async (c: never) => ({ ...(await (sts(r).send as (x: never) => Promise<object>)(c)), AssumedRoleUser: { Arn: "arn:aws:sts::333333333333:assumed-role/x/y" } })) as never });
    await expect((await open(account, w, A)).step("observe", async () => "ran")).rejects.toThrow("did not come from the managed AWS account");
  });
});

describe("two environments in one account", () => {
  it("deploy, serve, update and remove one without touching the other", async () => {
    const a = await open(account, w, A), b = await open(account, w, B);
    const da = await deployAll(a), secret = await writeManagedSecret(await open(account, w, B, "secret.write"), "DB_URL", "value-1", "t".repeat(32));
    const before = account.holding(b.target.names.key);
    const db = await deployAll(b, { secrets: [{ name: "DB_URL", arn: secret.arn, versionId: secret.versionId }] });
    expect(before).toHaveLength(1);
    expect(da.host).not.toBe(db.host);
    expect(await readServing(a, { image: da.spec.image, taskDefinitionArn: da.taskDefinitionArn })).toMatchObject({ state: "serving", problems: [], runningDigest: `sha256:${"1".repeat(64)}` });

    // repeat is a no-op for one operation; a new port and image replace the rule's target
    expect((await deployAll(a)).taskDefinitionArn).toBe(da.taskDefinitionArn);
    const again = await deployAll(a, { port: 9090, image: imageOf(a, "2") });
    expect(again.taskDefinitionArn).not.toBe(da.taskDefinitionArn);
    expect(await readServing(a, { image: da.spec.image, taskDefinitionArn: da.taskDefinitionArn })).toMatchObject({ state: "drifted" });

    const archive = Buffer.from("source"), digest = createHash("sha256").update(archive).digest("hex");
    await storeManagedSource(a, archive, digest);
    const others = JSON.stringify(account.holding(b.target.names.key));
    w.bindings.set(A.environmentId, bindingFor(A, { state: "draining" }));
    const released: number[] = [];
    const result = await teardownEnvironment(await open(account, w, A, "infrastructure.destroy"), async v => { released.push(v); }, { pollMs: 0 });
    expect(result).toEqual({ state: "removed", remaining: [] });
    expect(released).toEqual([1]);
    expect(account.holding(a.target.names.key)).toEqual([]);
    expect(JSON.stringify(account.holding(b.target.names.key))).toBe(others);
    expect((await readServing(b, { image: db.spec.image, taskDefinitionArn: db.taskDefinitionArn })).state).toBe("serving");
    expect(account.denied).toEqual([]);
  });

  it("denies direct calls from A's sessions on B's resources", async () => {
    const a = await open(account, w, A), b = await open(account, w, B), destroy = async () => { w.bindings.set(A.environmentId, bindingFor(A, { state: "draining" })); return open(account, w, A, "infrastructure.destroy"); };
    await deployAll(a); const db = await deployAll(b);
    const n = b.target.names, archive = Buffer.from("x"), digest = createHash("sha256").update(archive).digest("hex");
    const { s3Key, bucket } = await storeManagedSource(b, archive, digest);
    const deny = async (p: Promise<unknown>) => { await expect(p).rejects.toThrow(/AccessDenied/); };
    await deny(a.step("observe", s => s.client(ECSClient).send(new DescribeServicesCommand({ cluster: n.cluster, services: [n.service] }))));
    await deny(a.step("observe", s => s.client(ECSClient).send(new ListTasksCommand({ cluster: n.cluster }))));
    await deny(a.step("build.source", s => s.client(S3Client).send(new GetObjectCommand({ Bucket: bucket, Key: s3Key }))));
    await deny(a.step("route", s => s.client(ElasticLoadBalancingV2Client).send(new ModifyRuleCommand({ RuleArn: db.route.ruleArn, Actions: [] }))));
    // a task of A that would run with B's role, and so with B's secrets
    await deny(a.step("workload", s => s.client(ECSClient).send(new RegisterTaskDefinitionCommand({ family: a.target.names.appFamily, executionRoleArn: managedArns(b.target).runRole, containerDefinitions: [] }))));
    const d = await destroy();
    await deny(d.step("teardown.route", s => s.client(ElasticLoadBalancingV2Client).send(new DeleteRuleCommand({ RuleArn: db.route.ruleArn }))));
    await deny(d.step("teardown.workload", s => s.client(ECSClient).send(new StopTaskCommand({ cluster: n.cluster, task: [...account.tasks.values()].find(t => t.cluster === n.cluster).taskArn }))));
  });

  it("refuses an object that carries our name but another owner or a wider setting", async () => {
    const a = await open(account, w, A), n = a.target.names;
    await deployAll(a);
    account.roles.get(n.runRole).attached.push({ PolicyName: "AdministratorAccess" });
    await expect(deployAll(a)).rejects.toThrow("exists with an unexpected owner");
    account.roles.get(n.runRole).attached.length = 0;
    const group = [...account.groups.values()][0];
    group.rules.push({ SecurityGroupRuleId: "sgr-x", IsEgress: false, IpProtocol: "tcp", FromPort: 22, ToPort: 22, CidrIpv4: "0.0.0.0/0" });
    await expect(deployAll(a)).rejects.toThrow("A network rule exists");
    group.rules.pop();
    group.Tags = [{ Key: "zenith:key", Value: b20() }];
    await expect(deployAll(a)).rejects.toThrow("The security group exists");
    function b20() { return targetFor(B).names.key; }
  });

  it("accepts only its own pinned image, its own secrets and small sizes", async () => {
    const a = await open(account, w, A), b = await open(account, w, B), t = a.target;
    const secretOfB = { name: "X", arn: managedArns(b.target).secrets.replace("*", "X-abc123"), versionId: "v".repeat(32) };
    for (const over of [{ image: imageOf(b) }, { image: `${imageOf(a).split("@")[0]}:latest` }, { image: `nginx@sha256:${"1".repeat(64)}` }, { secrets: [secretOfB] }, { replicas: 3 }, { vcpu: 4 }, { memoryMb: 30000 }, { port: 80 }, { healthPath: "x" }, { environment: { AWS_PROFILE: "x" } }]) expect(() => assertServiceSpec(t, specOf(a, over)), JSON.stringify(over)).toThrow();
    for (const u of [undefined, "", "0", "root", "0:0", "root:root", "00", "bad user"]) expect(effectiveUser(u)).toBe("10001:10001");
    expect(effectiveUser("node")).toBe("node");
  });
});

describe("one deployment", () => {
  it("claims the host before it writes a rule, and reports what AWS serves", async () => {
    const op = await open(account, w, A), run = (claimHost: (h: string) => Promise<void>) => deployManagedEnvironment(op, { spec: specOf(op), slug: "shop", claimHost, timeoutMs: 0, pollMs: 0 });
    await expect(run(async () => { throw new Error("host taken"); })).rejects.toThrow("host taken");
    expect([account.rules.size, account.services.size]).toEqual([0, 0]);
    await expect(run(async () => { expect(account.rules.size).toBe(0); })).resolves.toMatchObject({ state: "serving", host: managedHost(op.target, "shop"), problems: [] });
    expect(account.denied).toEqual([]);
  });
});

describe("host names", () => {
  const rule = (hosts: string[], owner = targetFor(B).names.key) => { const RuleArn = `${targetFor(A).config.httpsListenerArn.replace(":listener/", ":listener-rule/")}/${account.hex(16)}`; account.rules.set(RuleArn, { RuleArn, Priority: String(account.rules.size + 1), Conditions: hosts.length ? [{ Field: "host-header", HostHeaderConfig: { Values: hosts } }] : [{ Field: "path-pattern", Values: ["/*"] }], Actions: [{ Type: "forward", TargetGroupArn: "arn:x" }], tags: { "zenith:key": owner } }); return RuleArn; };
  const group = () => `arn:aws:elasticloadbalancing:eu-west-1:222222222222:targetgroup/${targetFor(A).names.key}-p8080/1`;
  const route = async (host = managedHost(targetFor(A), "shop")) => ensureRoute(await open(account, w, A), { host, targetGroupArn: group() });

  it("are derived, one label deep and safe for odd slugs", () => {
    for (const slug of ["Shop", "xn--test", "a.b", "", "-", "é".repeat(80), "x".repeat(200)]) expect(managedHost(targetFor(A), slug)).toMatch(/^(?!xn--)[a-z0-9]([a-z0-9-]{0,61})[a-z0-9]\.apps\.example\.net$/);
    expect(managedHost(targetFor(A), "shop")).not.toBe(managedHost(targetFor(B), "shop"));
  });
  it("refuse a host this environment did not derive", async () => {
    for (const host of [managedHost(targetFor(B), "shop"), `*.${"apps.example.net"}`, "zenith.example.com", `x.${managedHost(targetFor(A), "shop")}`]) await expect(route(host)).rejects.toThrow("not derived");
    expect(account.rules.size).toBe(0);
  });
  it("refuse when another rule already answers: same host, wildcard, or no host at all", async () => {
    const host = managedHost(targetFor(A), "shop");
    for (const hosts of [[host], ["*.apps.example.net"], ["shop-????????????.apps.example.net"], []]) { account.rules.clear(); rule(hosts); await expect(route(), hosts.join()).rejects.toThrow("already answers"); expect(account.rules.size).toBe(1); }
  });
  it("refuse when the load balancer would serve unmatched hosts", async () => {
    account.defaultAction = [{ Type: "forward", TargetGroupArn: "arn:x" }];
    await expect(route()).rejects.toThrow("does not refuse unmatched hosts");
  });
  it("detect a rule that appears during the write", async () => {
    let reads = 0;
    account.inject = name => { if (name.endsWith("DescribeRules") && ++reads === 2) rule(["*.apps.example.net"]); return undefined; };
    await expect(route()).rejects.toThrow("already answers");
  });
  it("try the next free priority when another environment takes one first", async () => {
    let first = true;
    account.inject = name => { if (name.endsWith("CreateRule") && first) { first = false; return "PriorityInUseException"; } return undefined; };
    await expect(route()).resolves.toMatchObject({ priority: expect.any(Number) });
  });
  it("are removed by owner tag, leaving other rules", async () => {
    const other = rule(["else.apps.example.net"]); await route();
    w.bindings.set(A.environmentId, bindingFor(A, { state: "draining" }));
    await expect(removeRoute(await open(account, w, A, "infrastructure.destroy"))).resolves.toEqual({ removed: 1 });
    expect([...account.rules.keys()]).toEqual([other]);
  });
});

describe("teardown readback", () => {
  const start = async () => { await deployAll(await open(account, w, A)); w.bindings.set(A.environmentId, bindingFor(A, { state: "draining" })); return open(account, w, A, "infrastructure.destroy"); };
  const never = async () => { throw new Error("released"); };
  it("keeps the binding when something is left, or cannot be read", async () => {
    const op = await start();
    account.inject = name => {
      if (name === "CloudWatchLogs.DeleteLogGroup") return "ResourceNotFoundException"; // AWS says it is gone while it is not
      return undefined;
    };
    await expect(teardownEnvironment(op, never, { pollMs: 0 })).resolves.toEqual({ state: "incomplete", remaining: [{ kind: "log_group", status: "present" }] });
    account.inject = undefined; let gone = false;
    account.inject = name => { if (name === "ECS.DeleteCluster") gone = true; return gone && name === "ECS.DescribeClusters" ? "ServerException" : undefined; };
    await expect(teardownEnvironment(op, never, { pollMs: 0 })).resolves.toEqual({ state: "incomplete", remaining: [{ kind: "cluster", status: "unknown" }] });
    account.inject = undefined;
    let released = 0;
    await expect(teardownEnvironment(op, async () => { released++; }, { pollMs: 0 })).resolves.toEqual({ state: "removed", remaining: [] });
    expect(released).toBe(1);
  });
  it("waits for network interfaces, then gives up without claiming success", async () => {
    const op = await start(); let clock = 0;
    account.inject = name => (name === "EC2.DeleteSecurityGroup" ? "DependencyViolation" : undefined);
    await expect(teardownEnvironment(op, never, { pollMs: 0, timeoutMs: 5, now: () => clock++ })).rejects.toThrow("did not finish stopping");
  });
});
