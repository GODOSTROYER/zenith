/**
 * Two workspaces, and two environments in one account: can any principal Zenith creates for one act on the other?
 *
 * Every policy, trust document, boundary and security-group rule is the generated one (applied-account.ts); the
 * judge is iam-evaluator.ts, whose header lists what it cannot model. This is offline evidence about the documents
 * Zenith writes. Only a run in a real account shows that AWS enforces them: tests/adversarial/live.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { sessionPolicyFor } from "@/lib/credentials/aws/session-policy";
import { statementsOf, type Statement } from "../../credentials/cfn";
import { ISSUER, applied, bootstrapRoles, contextFor, probes, subjectOf, type Applied, type Probe, type Tenant } from "./applied-account";
import { assumeRole, authorize, type Principal } from "./iam-evaluator";

const ONE = "111111111111", TWO = "222222222222";
const region = "eu-west-1";
const tenants = {
  a: { workspaceId: "ws-a", environmentId: "env-a1b2c3d4", accountId: ONE, region, host: "a.acme.io" },
  /** another workspace connected to the SAME account */
  sameAccount: { workspaceId: "ws-b", environmentId: "env-e5f6a7b8", accountId: ONE, region, host: "b.acme.io" },
  /** a second environment of workspace a in the same account, whose id extends the first one's */
  sibling: { workspaceId: "ws-a", environmentId: "env-a1b2c3d4-eu", accountId: ONE, region, host: "eu.acme.io" },
  otherAccount: { workspaceId: "ws-c", environmentId: "env-a1b2c3d4", accountId: TWO, region, host: "c.acme.io" },
} satisfies Record<string, Tenant>;
type Name = keyof typeof tenants;

let world: Record<Name, Applied>;
beforeAll(() => { world = Object.fromEntries(Object.entries(tenants).map(([k, t]) => [k, applied(t)])) as Record<Name, Applied>; }, 60_000);

/** The policy attached to the probed resource, if Zenith writes one. */
const resourcePolicy = (target: Applied, p: Probe): Statement[] | undefined => target.resourcePolicies.get(p.resource.startsWith("arn:aws:s3:::") ? p.resource.split("/")[0] : p.resource);
const decide = (who: Principal, target: Applied, p: Probe) => authorize(who, { ...p, context: contextFor(who, target.tenant, p.context) }, resourcePolicy(target, p));
/** Everything `who` may do to `target`, as readable lines. */
const reach = (who: Principal, target: Applied): string[] => probes(target).filter((p) => decide(who, target, p).allowed).map((p) => `${p.area}: ${who.arn.split("/")[1]} may ${p.action} on ${p.resource}`);

const AREAS = ["source", "artefacts", "secrets", "logs", "running services", "routes", "role assumption", "builds", "database", "queue", "cache", "object store", "published site", "deployed image pointer"];
const PAIRS: [Name, Name][] = [["a", "sameAccount"], ["sameAccount", "a"], ["a", "sibling"], ["sibling", "a"], ["a", "otherAccount"], ["otherAccount", "a"]];

describe("the probe set is real", () => {
  it("covers every area and every role family Zenith creates for an environment", () => {
    expect([...new Set(probes(world.a).map((p) => p.area))].sort()).toEqual([...AREAS].sort());
    const suffixes = world.a.roles.map((r) => /-(build|exec|role|events|flow)$/.exec(r.arn)?.[1]);
    expect(suffixes).not.toContain(undefined);
    expect([...new Set(suffixes)].sort()).toEqual(["build", "events", "exec", "flow", "role"]);
  });

  it("positive control: each role can do its own job, so a denial elsewhere is not an empty policy", () => {
    const own = (suffix: string) => world.a.roles.filter((r) => r.arn.endsWith(suffix)).flatMap((r) => reach(r, world.a)).join("\n");
    expect(own("-build")).toMatch(/source: .* s3:GetObject on .*\/zenith\/env-a1b2c3d4\//);
    expect(own("-build")).toMatch(/artefacts: .* ecr:PutImage/);
    expect(own("-build")).toMatch(/published site: .* s3:PutObject/);
    expect(own("-build")).toMatch(/routes: .* cloudfront:CreateInvalidation/);
    expect(own("-exec")).toMatch(/secrets: .* secretsmanager:GetSecretValue/);
    expect(own("-exec")).toMatch(/artefacts: .* ecr:BatchGetImage/);
    expect(own("-exec")).toMatch(/logs: .* logs:PutLogEvents/);
    expect(own("-role")).toMatch(/object store: .* s3:GetObject/);
    expect(own("-role")).toMatch(/secrets: .*rds!db-/);
    expect(own("-events")).toMatch(/running services: .* ecs:RunTask/);
  });

  it("negative control: a policy widened to a name prefix is caught", () => {
    const exec = world.a.roles.find((r) => r.arn.endsWith("-web-exec"))!;
    const widened = { ...exec, identity: [...exec.identity, { Effect: "Allow" as const, Action: "secretsmanager:GetSecretValue", Resource: `arn:aws:secretsmanager:${region}:${ONE}:secret:zenith/*` }] };
    expect(reach(widened, world.sameAccount).join()).toMatch(/secrets: zenith-env-a1b2c3d4-web-exec may secretsmanager:GetSecretValue/);
  });
});

describe.each(PAIRS)("roles of %s against everything of %s", (from, to) => {
  it("are denied on source, artefacts, secrets, logs, services, routes, data and roles", () => {
    const reached = world[from].roles.flatMap((r) => reach(r, world[to]));
    expect(reached).toEqual([]);
  });
});

describe("role trust", () => {
  const services = ["codebuild.amazonaws.com", "ecs-tasks.amazonaws.com", "events.amazonaws.com", "vpc-flow-logs.amazonaws.com", "lambda.amazonaws.com", "ec2.amazonaws.com"];
  it("no role trusts another role, an account or the public", () => {
    for (const target of Object.values(world)) for (const role of target.roles) for (const st of role.trust) {
      expect(Object.keys(st.Principal as object), role.arn).toEqual(["Service"]);
      expect(services).toEqual(expect.arrayContaining([(st.Principal as { Service: string | string[] }).Service].flat()));
    }
  });
  it("a build role serves only its own project, in its own account", () => {
    const build = world.a.roles.find((r) => r.arn.endsWith("-web-build"))!;
    const codebuild = { type: "Service" as const, service: "codebuild.amazonaws.com" };
    const projectOf = (x: Applied, label = "build_pipeline_web") => String(x.all("aws_codebuild_project")[label].arn);
    const as = (arn: string) => assumeRole(codebuild, build, "sts:AssumeRole", contextFor(build, world.a.tenant, { "aws:SourceAccount": arn.split(":")[4], "aws:SourceArn": arn })).allowed;
    expect(as(projectOf(world.a))).toBe(true);
    for (const foreign of [projectOf(world.a, "build_pipeline_site"), projectOf(world.sameAccount), projectOf(world.sibling), projectOf(world.otherAccount)]) expect(as(foreign), foreign).toBe(false);
  });
});

describe("Zenith's own access to the customer accounts", () => {
  const session = (capability: string, t: Tenant): Statement[] => statementsOf(sessionPolicyFor(capability, { accountId: t.accountId, region: t.region, environmentId: t.environmentId })!);

  it.each(["observe", "deploy", "secretWriter"] as const)("the %s role of one account has no reach into another account", (role) => {
    const roles = { a: bootstrapRoles(tenants.a), otherAccount: bootstrapRoles(tenants.otherAccount) };
    expect(reach(roles.a[role], world.otherAccount)).toEqual([]);
    expect(reach(roles.otherAccount[role], world.a)).toEqual([]);
  });

  it.each(["observe", "deploy", "secretWriter"] as const)("the %s role accepts only its own workspace's token", (role) => {
    const target = bootstrapRoles(tenants.a)[role];
    const as = (t: Tenant, provider = `arn:aws:iam::${ONE}:oidc-provider/${ISSUER}`) => assumeRole({ type: "Federated", provider }, target, "sts:AssumeRoleWithWebIdentity", { [`${ISSUER}:aud`]: "sts.amazonaws.com", [`${ISSUER}:sub`]: subjectOf(t), "sts:RoleSessionName": "zenith-op" }).allowed;
    expect(as(tenants.a)).toBe(true);
    expect(as(tenants.sameAccount)).toBe(false);
    expect(as(tenants.otherAccount)).toBe(false);
    expect(as(tenants.a, `arn:aws:iam::${ONE}:oidc-provider/other.example`)).toBe(false);
  });

  it("a log session for one environment cannot read another environment's logs in the same account", () => {
    const { observe } = bootstrapRoles(tenants.a);
    const reader = { ...observe, session: session("logs.read", tenants.a) };
    const logs = (x: Applied) => reach(reader, x).filter((l) => l.startsWith("logs:"));
    expect(logs(world.a).join()).toMatch(/logs:GetLogEvents|logs:FilterLogEvents/);
    expect(logs(world.sameAccount)).toEqual([]);
  });

  /** Two environments of one workspace share an account, and the id of one extends the id of the other. */
  describe.each([["a", "sibling"], ["sibling", "a"], ["a", "sameAccount"]] as [Name, Name][])("a session for %s, next to %s in the same account", (own, other) => {
    const as = (role: "observe" | "deploy", capability: string): Principal => ({ ...bootstrapRoles(tenants[own])[role], session: session(capability, tenants[own]) });
    const actionsOn = (who: Principal, x: Applied, area: string) => [...new Set(probes(x).filter((p) => p.area === area && decide(who, x, p).allowed).map((p) => `${p.action} ${p.resource}`))];

    it("logs.read reads every log group of its own environment and none of the other's", () => {
      const reader = as("observe", "logs.read");
      // network flow records are not a service's logs, and logs.read does not cover them
      const groups = Object.values(world[own].all("aws_cloudwatch_log_group")).map((g) => String(g.arn)).filter((g) => !g.endsWith("/vpc-flow-logs"));
      expect(groups.some((g) => g.includes(":log-group:/zenith/zenith-"))).toBe(true);
      expect(groups.some((g) => g.includes(":log-group:/aws/codebuild/"))).toBe(true);
      const read = actionsOn(reader, world[own], "logs");
      for (const g of groups) expect(read.filter((line) => line.includes(` ${g}`)).map((line) => line.split(" ")[0]), g).toEqual(expect.arrayContaining(["logs:FilterLogEvents", "logs:GetLogEvents"]));
      expect(reach(reader, world[other]).filter((line) => line.startsWith("logs:"))).toEqual([]);
    });

    it.each(["service.restart", "service.scale"])("%s updates each of its own services and nothing of the other's", (capability) => {
      const who = as("deploy", capability);
      const services = Object.values(world[own].all("aws_ecs_service")).map((s) => String(s.arn));
      expect(services.length).toBeGreaterThan(0);
      expect(actionsOn(who, world[own], "running services").sort()).toEqual(services.map((s) => `ecs:UpdateService ${s}`).sort());
      expect(reach(who, world[other])).toEqual([]);
      const cluster = (x: Applied) => Object.values(x.all("aws_ecs_cluster")).map((c) => decide(who, x, { area: "running services", action: "ecs:DescribeClusters", resource: String(c.arn), resourceAccount: x.tenant.accountId }).allowed);
      expect(new Set(cluster(world[own]))).toEqual(new Set([true]));
      expect(new Set(cluster(world[other]))).toEqual(new Set([false]));
    });

    it("database.snapshot copies its own database under its own tag, and neither reads nor retags the other's", () => {
      const who = as("deploy", "database.snapshot");
      const requested = { "aws:RequestTag/zenith:managed": "true", "aws:RequestTag/zenith:environment": tenants[own].environmentId };
      const may = (x: Applied, action: string, kind: "db" | "snapshot", context: Record<string, string | null> = {}) => Object.values(x.all("aws_db_instance")).map((b) =>
        decide(who, x, { area: "database", action, resource: kind === "db" ? String(b.arn) : `${String(b.arn).replace(":db:", ":snapshot:")}-zenith-0123456789ab`, resourceAccount: x.tenant.accountId, context: { ...requested, ...context } }).allowed);
      const fresh = { "aws:ResourceTag/zenith:environment": null, "aws:ResourceTag/zenith:managed": null, "aws:ResourceTag/zenith:workspace": null };
      expect(may(world[own], "rds:CreateDBSnapshot", "db")).toEqual([true]);
      expect(may(world[own], "rds:CreateDBSnapshot", "snapshot", fresh)).toEqual([true]);
      expect(may(world[own], "rds:AddTagsToResource", "snapshot", fresh)).toEqual([true]);
      expect(may(world[own], "rds:CreateDBSnapshot", "snapshot", { ...fresh, "aws:RequestTag/zenith:environment": tenants[other].environmentId })).toEqual([false]);
      expect(may(world[other], "rds:CreateDBSnapshot", "db")).toEqual([false]);
      expect(may(world[other], "rds:AddTagsToResource", "snapshot")).toEqual([false]);
      expect(reach(who, world[other])).toEqual([]);
    });

    it.each(["infrastructure.apply", "deployment.deploy"])("%s changes nothing that is tagged for the other", (capability) => {
      const who = as("deploy", capability);
      const changes = (x: Applied) => reach(who, x).filter((line) => !/ may \w[\w-]*:(Describe|List|Get|BatchGet)/.test(line));
      expect(changes(world[own]).length).toBeGreaterThan(20);
      // S3 sends no resource tag to IAM, so the bucket name patterns of the deploy role are the control there.
      expect(changes(world[other]).filter((line) => !/ may s3:/.test(line))).toEqual([]);
    });
  });
});

describe("network paths", () => {
  type Rule = { security_group_id: string; cidr_ipv4?: string; referenced_security_group_id?: string; from_port: number; to_port: number; ip_protocol: string };
  const rules = (x: Applied, direction: "ingress" | "egress") => Object.values(x.all(`aws_vpc_security_group_${direction}_rule`)) as unknown as Rule[];
  const groups = (x: Applied) => Object.entries(x.all("aws_security_group")).map(([label, g]) => ({ label, id: String(g.id), vpc: String(g.vpc_id) }));
  const int = (ip: string) => ip.split(".").reduce((n, o) => n * 256 + Number(o), 0);
  const inCidr = (ip: string, cidr: string) => { const [base, bits] = cidr.split("/"); const size = 2 ** (32 - Number(bits)); return Math.floor(int(ip) / size) === Math.floor(int(base) / size); };

  it.each(PAIRS)("no security-group rule of %s names a group of %s, and every group sits in its own network", (from, to) => {
    const foreign = new Set(groups(world[to]).map((g) => g.id));
    for (const rule of [...rules(world[from], "ingress"), ...rules(world[from], "egress")]) {
      expect(rule.security_group_id).toMatch(/^sg-[0-9a-f]+$/);
      expect(foreign.has(rule.security_group_id)).toBe(false);
      expect(rule.referenced_security_group_id === undefined || !foreign.has(rule.referenced_security_group_id)).toBe(true);
    }
    const vpcs = (x: Applied) => new Set(groups(x).map((g) => g.vpc));
    expect(vpcs(world[from]).size).toBe(1);
    expect([...vpcs(world[from])].some((v) => vpcs(world[to]).has(v))).toBe(false);
  });

  it("no compiled environment joins networks", () => {
    for (const type of ["aws_vpc_peering_connection", "aws_ec2_transit_gateway", "aws_ec2_transit_gateway_vpc_attachment", "aws_vpn_connection", "aws_vpclattice_service_network", "aws_ram_resource_share", "aws_vpc_endpoint_service"]) expect(Object.keys(world.a.all(type)), type).toEqual([]);
  });

  it("only the load balancer accepts traffic from an address range, on 80 and 443", () => {
    const label = new Map(groups(world.a).map((g) => [g.id, g.label]));
    const open = rules(world.a, "ingress").filter((r) => r.cidr_ipv4).map((r) => `${label.get(r.security_group_id)} ${r.from_port}-${r.to_port}`).sort();
    expect(open).toEqual(["load_balancer_public_sg 443-443", "load_balancer_public_sg 80-80"]);
  });

  it("a workload may leave only on TCP 443 to public addresses, or to a group of its own environment", () => {
    const own = new Set(groups(world.a).map((g) => g.id));
    for (const r of rules(world.a, "egress")) {
      expect(r.ip_protocol).toBe("tcp");
      if (r.referenced_security_group_id) { expect(own.has(r.referenced_security_group_id)).toBe(true); continue; }
      expect([r.from_port, r.to_port]).toEqual([443, 443]);
      // metadata, task credentials, another environment's private address, a peered or on-premises range, shared address space
      for (const ip of ["169.254.169.254", "169.254.170.2", "10.0.10.7", "172.16.0.9", "192.168.1.1", "100.64.0.1"]) expect(inCidr(ip, r.cidr_ipv4!), `${ip} in ${r.cidr_ipv4}`).toBe(false);
    }
    expect(rules(world.a, "egress").some((r) => r.cidr_ipv4 && inCidr("52.95.110.1", r.cidr_ipv4))).toBe(true);
  });
});
