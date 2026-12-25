/**
 * What an AWS account would hold after Zenith applied one environment, computed offline.
 *
 * The configuration is the real one: manifest → graph expansion → every registered AWS driver → assembled
 * workspace. The role boundaries and the customer roles come from the shipped CloudFormation template. This file
 * only fills in the values AWS or the provider would return (ARNs, ids, random suffixes) and resolves references
 * between resources. An expression or attribute it does not know throws, so nothing is skipped in silence.
 */
import { createHash } from "node:crypto";
import { findDriver, type CompileContext, type TofuFragment } from "@/lib/drivers/types";
import { NOT_YET_IMPLEMENTED, registerAwsDrivers } from "@/lib/providers/aws/drivers";
import { refLocalName } from "@/lib/providers/aws/drivers/shared";
import { namePrefix } from "@/lib/execution/session";
import { expandManifest, upgradeManifest, type ExpandEnv } from "@/lib/resources";
import { assembleWorkspace } from "@/lib/tofu/workspace";
import { TEMPLATE_PATH } from "../../../deploy/aws/tools/generate-tofu-policies";
import { loadTemplate, makeEvaluator, resolveResource, statementsOf, type Statement } from "../../credentials/cfn";
import { bind, manifest, res, route, svc } from "../../resources/_fixtures";
import type { Context, Principal, Request, Role } from "./iam-evaluator";

export interface Tenant { workspaceId: string; environmentId: string; accountId: string; region: string; host: string }

type Body = Record<string, unknown>;
type Blocks = Record<string, Record<string, Body>>;

/** One tenant's system: a web service and a static site from source, a worker, a schedule, data, a queue, a route. */
function system(t: Tenant) {
  const secret = (key: string) => ({ key, secretRef: `vault:${t.workspaceId}/${key}` });
  return manifest({
    services: [
      svc({ id: "web", name: "web", kind: "web", replicas: 2, port: 3000, healthPath: "/healthz", source: { type: "git", repo: "https://github.com/acme/web", ref: "main", dockerfile: "Dockerfile" }, env: [secret("API_KEY")] }),
      svc({ id: "worker", name: "worker", kind: "worker", source: { type: "image", image: "ghcr.io/acme/worker:1.0.0" }, env: [secret("API_KEY")] }),
      svc({ id: "nightly", name: "nightly", kind: "cron", schedule: "0 3 * * *" }),
      svc({ id: "site", name: "site", kind: "static", source: { type: "git", repo: "https://github.com/acme/site", ref: "main" } }),
    ],
    resources: [res({ id: "db", name: "db", kind: "postgres" }), res({ id: "cache", name: "cache", kind: "redis" }), res({ id: "uploads", name: "uploads", kind: "object_store" }), res({ id: "jobs", name: "jobs", kind: "queue" })],
    routes: [route({ id: "route", host: t.host }), route({ id: "docs", host: `docs.${t.host}` })],
    bindings: [bind("http", "route", "web", "http"), bind("docs", "docs", "site", "http"), bind("sql", "web", "db", "sql"), bind("cache", "web", "cache", "cache"), bind("blob", "web", "uploads", "blob"), bind("publish", "web", "jobs", "queue_publish"), bind("consume", "worker", "jobs", "queue_consume")],
  });
}

function compile(t: Tenant): { resource: Blocks; data: Blocks; locals: Record<string, string> } {
  registerAwsDrivers();
  const env: ExpandEnv = { id: t.environmentId, name: "production", class: "production", provider: "aws", region: t.region, baseDomain: "acme.io" };
  const graph = expandManifest(upgradeManifest(system(t), { provider: "aws", region: t.region }), env);
  const ctx: CompileContext = {
    environmentId: t.environmentId, namePrefix: namePrefix(t.environmentId), region: t.region, allowExperimentalAws: true,
    awsBootstrap: { accountId: t.accountId, partition: "aws", bootstrapNameSuffix: "" },
    tags: { "zenith:workspace": t.workspaceId, "zenith:environment": t.environmentId, "zenith:managed": "true" },
    node: (address) => graph.nodes.find((n) => n.address === address),
    ref: (address, attribute) => `\${local.${refLocalName(address, attribute)}}`,
  };
  const fragments = new Map<string, TofuFragment>();
  for (const node of graph.nodes) {
    const driver = findDriver("aws", node.nativeType);
    if (!driver) { if (NOT_YET_IMPLEMENTED.has(node.nativeType)) continue; throw new Error(`no driver for ${node.address}`); }
    fragments.set(node.address, driver.compile!(node, ctx));
  }
  const ws = assembleWorkspace({ graph, fragments, providerSet: "aws", region: t.region, tags: ctx.tags, backend: { kind: "s3", bucket: `zenith-state-${t.accountId}` }, stateKey: `zenith/${t.workspaceId}/${t.environmentId}/terraform.tfstate` });
  return JSON.parse(ws.files.find((f) => f.path === "main.tf.json")!.content);
}

/** Attributes AWS returns after creation, from the resolved body. `id(n)` is a stable stand-in for a random id. */
function computed(type: string, b: Body, t: Tenant, id: (n: number) => string): Record<string, string> | undefined {
  const arn = (service: string, rest: string, region = t.region) => `arn:aws:${service}:${region}:${t.accountId}:${rest}`;
  const name = String(b.name ?? "");
  switch (type) {
    case "random_id": return { hex: id(8) };
    case "aws_s3_bucket": return { arn: `arn:aws:s3:::${b.bucket}`, id: String(b.bucket) };
    case "aws_ecr_repository": return { arn: arn("ecr", `repository/${name}`), id: name, repository_url: `${t.accountId}.dkr.ecr.${t.region}.amazonaws.com/${name}` };
    case "aws_cloudwatch_log_group": return { arn: arn("logs", `log-group:${name}`), id: name };
    case "aws_iam_role": return { arn: arn("iam", `role/${name}`, ""), id: name };
    case "aws_secretsmanager_secret": { const a = arn("secretsmanager", `secret:${name}-${id(6)}`); return { arn: a, id: a }; }
    case "aws_sqs_queue": return { arn: arn("sqs", name), url: `https://sqs.${t.region}.amazonaws.com/${t.accountId}/${name}` };
    case "aws_ecs_cluster": return { arn: arn("ecs", `cluster/${name}`), id: arn("ecs", `cluster/${name}`) };
    case "aws_ecs_service": return { arn: `${String(b.cluster).replace(":cluster/", ":service/")}/${name}` };
    case "aws_ecs_task_definition": return { arn: arn("ecs", `task-definition/${b.family}:1`), arn_without_revision: arn("ecs", `task-definition/${b.family}`) };
    case "aws_codebuild_project": return { arn: arn("codebuild", `project/${name}`) };
    case "aws_db_instance": return { arn: arn("rds", `db:${b.identifier}`), resource_id: `db-${id(26).toUpperCase()}`, "master_user_secret[0].secret_arn": arn("secretsmanager", `secret:rds!db-${id(12)}-${id(6)}`), address: `${b.identifier}.rds.example`, port: "5432" };
    case "aws_elasticache_replication_group": return { arn: arn("elasticache", `replicationgroup:${b.replication_group_id}`), id: String(b.replication_group_id), primary_endpoint_address: "cache.example" };
    case "aws_elasticache_user": return { arn: arn("elasticache", `user:${b.user_id}`) };
    case "aws_lb": return { arn: arn("elasticloadbalancing", `loadbalancer/app/${name}/${id(16)}`) };
    case "aws_lb_target_group": return { arn: arn("elasticloadbalancing", `targetgroup/${name}/${id(16)}`) };
    case "aws_lb_listener": return { arn: `${String(b.load_balancer_arn).replace(":loadbalancer/", ":listener/")}/${id(16)}` };
    case "aws_lb_listener_rule": return { arn: `${String(b.listener_arn).replace(":listener/", ":listener-rule/")}/${id(16)}` };
    case "aws_cloudfront_distribution": { const d = `E${id(13).toUpperCase()}`; return { arn: arn("cloudfront", `distribution/${d}`, ""), id: d, domain_name: `${d}.cloudfront.net`, hosted_zone_id: "Z2FDTNDATAQYW2" }; }
    case "aws_ssm_parameter": return { arn: arn("ssm", `parameter${name}`) };
    case "aws_vpc": return { id: `vpc-${id(17)}`, arn: arn("ec2", `vpc/vpc-${id(17)}`) };
    case "aws_security_group": return { id: `sg-${id(17)}` };
    case "aws_cloudwatch_event_rule": return { arn: arn("events", `rule/${name}`), id: name };
    default: return undefined;
  }
}

export interface Applied {
  tenant: Tenant;
  /** every resource of a type with its references resolved, by tofu label */
  all(type: string): Record<string, Body & { arn?: string }>;
  roles: (Role & Principal & { label: string })[];
  /** resource policies by the ARN they are attached to */
  resourcePolicies: ReadonlyMap<string, Statement[]>;
}

export function applied(t: Tenant): Applied {
  const main = compile(t);
  const cache = new Map<string, Body>();
  const id = (seed: string) => (n: number) => createHash("sha256").update(`${t.accountId}/${t.environmentId}/${seed}`).digest("hex").slice(0, n);

  function attribute(type: string, label: string, name: string): string {
    const body = main.resource[type]?.[label];
    if (!body) throw new Error(`reference to undefined ${type}.${label}`);
    // the attributes a body states itself (names) resolve without needing the rest of the body
    const stated = body[name];
    if (typeof stated === "string") return text(stated);
    const value = resource(type, label)[name];
    if (typeof value !== "string") throw new Error(`no value for ${type}.${label}.${name}`);
    return value;
  }
  function evaluate(expression: string): string {
    const e = expression.trim();
    let m = /^trimsuffix\((.+), "([^"]*)"\)$/.exec(e);
    if (m) { const v = evaluate(m[1]); return v.endsWith(m[2]) ? v.slice(0, -m[2].length) : v; }
    m = /^local\.([A-Za-z0-9_]+)$/.exec(e);
    if (m) { if (!(m[1] in main.locals)) throw new Error(`undefined local ${m[1]}`); return text(main.locals[m[1]]); }
    m = /^data\.aws_partition\.\w+\.(partition|dns_suffix)$/.exec(e);
    if (m) return m[1] === "partition" ? "aws" : "amazonaws.com";
    if (/^data\.aws_caller_identity\.\w+\.account_id$/.test(e)) return t.accountId;
    m = /^data\.aws_iam_policy_document\.(\w+)\.json$/.exec(e);
    if (m) return JSON.stringify(policyDocument(main.data.aws_iam_policy_document[m[1]]));
    m = /^(aws_\w+|random_id)\.(\w+)\.(.+)$/.exec(e);
    if (m) return attribute(m[1], m[2], m[3]);
    throw new Error(`cannot evaluate ${JSON.stringify(e.slice(0, 160))}`);
  }
  const text = (s: string): string => s.replace(/(?<!\$)\$\{([^{}]*)\}/g, (_m, e: string) => evaluate(e));

  /** Resolve what can be resolved; an unknown expression stays literal and only fails where it is used. */
  function lenient(v: unknown): unknown {
    if (typeof v === "string") { try { return text(v); } catch { return v; } }
    if (Array.isArray(v)) return v.map(lenient);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, lenient(x)]));
    return v;
  }
  function resource(type: string, label: string): Body {
    const key = `${type}.${label}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const body = lenient(Object.fromEntries(Object.entries(main.resource[type][label]).filter(([k]) => !["policy", "assume_role_policy", "container_definitions", "depends_on", "lifecycle"].includes(k)))) as Body;
    const out = { ...body, ...computed(type, body, t, id(key)) };
    cache.set(key, out);
    return out;
  }
  /** The provider's data source → IAM JSON, strictly resolved. */
  function policyDocument(doc: Body): { Version: string; Statement: Statement[] } {
    if (!doc) throw new Error("undefined policy document");
    const strict = (xs: unknown): string[] => (xs as string[]).map(text);
    return { Version: "2012-10-17", Statement: (doc.statement as Body[]).map((s) => {
      for (const k of Object.keys(s)) if (!["sid", "effect", "actions", "resources", "principals", "condition"].includes(k)) throw new Error(`policy document field ${k}`);
      const Principal = s.principals === undefined ? undefined : Object.fromEntries((s.principals as { type: string; identifiers: string[] }[]).map((p) => [p.type, strict(p.identifiers)])) as Record<string, string[]> | undefined;
      const Condition: Record<string, Record<string, unknown>> = {};
      for (const c of (s.condition ?? []) as { test: string; variable: string; values: string[] }[]) (Condition[c.test] ??= {})[c.variable] = strict(c.values);
      return { Effect: (s.effect ?? "Allow") as "Allow" | "Deny", Action: s.actions as string[], ...(s.resources ? { Resource: strict(s.resources) } : {}),
        ...(Principal ? { Principal: "*" in Principal ? "*" : Principal } : {}), ...(s.condition ? { Condition } : {}) };
    }) };
  }
  const policy = (v: unknown): Statement[] => statementsOf(text(String(v)));

  const roles = Object.entries(main.resource.aws_iam_role).map(([label, body]) => {
    const { arn, id: roleName } = resource("aws_iam_role", label) as { arn: string; id: string };
    const identity = Object.values(main.resource.aws_iam_role_policy).filter((p) => text(String(p.role)) === roleName).flatMap((p) => policy(p.policy));
    return { label, arn, identity, boundary: boundary(text(String(body.permissions_boundary)), t), trust: policy(body.assume_role_policy) };
  });
  for (const type of ["aws_iam_role_policy_attachment", "aws_iam_policy", "aws_secretsmanager_secret_policy", "aws_ecr_repository_policy", "aws_cloudwatch_log_resource_policy"]) {
    if (Object.keys(main.resource[type] ?? {}).length) throw new Error(`${type} is not modelled; teach applied-account.ts about it`);
  }
  const resourcePolicies = new Map<string, Statement[]>();
  for (const p of Object.values(main.resource.aws_s3_bucket_policy ?? {})) resourcePolicies.set(`arn:aws:s3:::${text(String(p.bucket))}`, policy(p.policy));
  for (const p of Object.values(main.resource.aws_sqs_queue_policy ?? {})) resourcePolicies.set(`queue:${text(String(p.queue_url))}`, policy(p.policy));

  return { tenant: t, roles, resourcePolicies, all: (type) => Object.fromEntries(Object.keys(main.resource[type] ?? {}).map((label) => [label, resource(type, label)])) };
}

/* ------------------------------ customer bootstrap ----------------------------- */

const template = loadTemplate(TEMPLATE_PATH);
const FAMILIES = ["AppBoundary", "BuildBoundary", "MachineBoundary", "SchedulerBoundary", "EksClusterBoundary", "EksNodeBoundary"];

function stack(t: Tenant, params: Record<string, string> = {}) {
  const evaluator = makeEvaluator(template, { params, pseudo: { partition: "aws", accountId: t.accountId, region: t.region } });
  return (logicalId: string) => resolveResource(template, evaluator, logicalId)!;
}

/** The shipped boundary a compiled role names. A role naming any other policy throws. */
function boundary(arn: string, t: Tenant): Statement[] {
  const at = stack(t);
  const family = FAMILIES.find((f) => arn === `arn:aws:iam::${t.accountId}:policy/${at(f).ManagedPolicyName}`);
  if (!family) throw new Error(`role carries an unknown boundary ${arn}`);
  return statementsOf(at(family).PolicyDocument);
}

export const ISSUER = "app.zenith.example/api/oidc";
export const subjectOf = (t: Tenant): string => `zenith:ws:${t.workspaceId}:conn:conn-${t.workspaceId}`;

/** The roles the customer's stack creates for this workspace's connection, with their real policies and trust. */
export function bootstrapRoles(t: Tenant): Record<"observe" | "deploy" | "secretWriter", Role & Principal> {
  const at = stack(t, { ZenithIssuerHost: ISSUER, ZenithOidcSubject: subjectOf(t), EnvironmentTagValue: "*" });
  const byArn = new Map(Object.entries(template.Resources).filter(([, r]) => r.Type === "AWS::IAM::ManagedPolicy").map(([logical]) => [`arn:aws:iam::${t.accountId}:policy/${at(logical).ManagedPolicyName}`, logical]));
  const role = (logicalId: string): Role & Principal => {
    const r = at(logicalId);
    const attached = ((r.ManagedPolicyArns ?? []) as string[]).flatMap((arn) => { const l = byArn.get(arn); if (!l) throw new Error(`unknown managed policy ${arn}`); return statementsOf(at(l).PolicyDocument); });
    const inline = ((r.Policies ?? []) as { PolicyDocument: unknown }[]).flatMap((p) => statementsOf(p.PolicyDocument));
    return { arn: `arn:aws:iam::${t.accountId}:role/${r.RoleName}`, identity: [...attached, ...inline], trust: statementsOf(r.AssumeRolePolicyDocument) };
  };
  return { observe: role("ObserveRole"), deploy: role("DeployRole"), secretWriter: role("SecretWriterRole") };
}

/* ----------------------------------- requests ---------------------------------- */

/** Every condition key AWS would evaluate, stated in full: `null` means AWS would not send it. */
export function contextFor(principal: Pick<Principal, "arn">, target: Tenant, over: Context = {}): Context {
  return {
    "aws:PrincipalArn": principal.arn, "aws:SecureTransport": "true", "s3:TlsVersion": "1.3", "s3:ResourceAccount": target.accountId, "s3:prefix": null,
    "aws:ResourceTag/zenith:managed": "true", "aws:ResourceTag/zenith:environment": target.environmentId, "aws:ResourceTag/zenith:workspace": target.workspaceId,
    "aws:ResourceTag/aws:rds:primaryDBInstanceArn": null, "aws:RequestTag/zenith:managed": null, "aws:RequestTag/zenith:environment": null, "aws:PrincipalTag/zenith:capability": null,
    "kms:ViaService": null, "kms:CallerAccount": null, "ecs:cluster": null, "iam:PassedToService": null, "iam:PermissionsBoundary": null, "iam:PolicyARN": null, "aws:SourceAccount": null, "aws:SourceArn": null, ...over,
  };
}

export interface Probe extends Omit<Request, "context"> { area: string; context?: Context }

/** Everything of a tenant another tenant could want, with the actions that would read, change or run it. */
export function probes(a: Applied): Probe[] {
  const t = a.tenant;
  const out: Probe[] = [];
  const add = (area: string, resource: string, actions: string[], context?: Context) => {
    if (!resource.startsWith("arn:aws:") || resource.includes("${")) throw new Error(`unresolved probe target ${resource}`);
    for (const action of actions) out.push({ area, action, resource, resourceAccount: t.accountId, ...(context ? { context } : {}) });
  };
  const arns = (type: string) => Object.values(a.all(type)).map((r) => String(r.arn));
  for (const [label, b] of Object.entries(a.all("aws_s3_bucket"))) {
    const area = label.startsWith("build_pipeline") ? "source" : label.startsWith("static_site") ? "published site" : "object store";
    add(area, String(b.arn), ["s3:ListBucket", "s3:GetBucketLocation", "s3:PutBucketPolicy", "s3:DeleteBucket"]);
    for (const key of [`zenith/${t.environmentId}/web/${"a".repeat(64)}.zip`, "index.html"]) add(area, `${b.arn}/${key}`, ["s3:GetObject", "s3:GetObjectVersion", "s3:PutObject", "s3:DeleteObject"]);
  }
  for (const arn of arns("aws_ecr_repository")) add("artefacts", arn, ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:PutImage", "ecr:InitiateLayerUpload", "ecr:BatchDeleteImage", "ecr:SetRepositoryPolicy", "ecr:DescribeImages"]);
  for (const arn of arns("aws_secretsmanager_secret")) add("secrets", arn, ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret", "secretsmanager:PutSecretValue", "secretsmanager:DeleteSecret"]);
  for (const b of Object.values(a.all("aws_db_instance"))) {
    add("secrets", String(b["master_user_secret[0].secret_arn"]), ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"], { "aws:ResourceTag/aws:rds:primaryDBInstanceArn": String(b.arn), "aws:ResourceTag/zenith:managed": null });
    add("database", String(b.arn), ["rds:ModifyDBInstance", "rds:DeleteDBInstance", "rds:CreateDBSnapshot"]);
    add("database", `arn:aws:rds-db:${t.region}:${t.accountId}:dbuser:${b.resource_id}/zenith_app`, ["rds-db:connect"]);
  }
  for (const arn of arns("aws_cloudwatch_log_group")) {
    add("logs", arn, ["logs:FilterLogEvents", "logs:StartQuery", "logs:DescribeLogStreams", "logs:DeleteLogGroup"]);
    for (const stream of ["ecs/web/0123", "build/0123"]) add("logs", `${arn}:log-stream:${stream}`, ["logs:GetLogEvents", "logs:PutLogEvents", "logs:CreateLogStream"]);
  }
  for (const arn of arns("aws_ecs_cluster")) add("running services", arn, ["ecs:DeleteCluster", "ecs:UpdateCluster"]);
  for (const arn of arns("aws_ecs_service")) {
    add("running services", arn, ["ecs:UpdateService", "ecs:DeleteService"]);
    add("running services", `${arn.replace(":service/", ":task/").replace(/\/[^/]+$/, "")}/${"0".repeat(32)}`, ["ecs:StopTask", "ecs:ExecuteCommand"], { "ecs:cluster": arn.replace(":service/", ":cluster/").replace(/\/[^/]+$/, "") });
  }
  for (const b of Object.values(a.all("aws_ecs_task_definition"))) add("running services", String(b.arn), ["ecs:RunTask"], { "ecs:cluster": `arn:aws:ecs:${t.region}:${t.accountId}:cluster/${b.family}` });
  for (const type of ["aws_lb", "aws_lb_listener", "aws_lb_listener_rule", "aws_lb_target_group"]) for (const arn of arns(type)) add("routes", arn, ["elasticloadbalancing:ModifyRule", "elasticloadbalancing:CreateRule", "elasticloadbalancing:DeleteRule", "elasticloadbalancing:ModifyListener", "elasticloadbalancing:RegisterTargets", "elasticloadbalancing:DeregisterTargets"]);
  for (const arn of arns("aws_cloudfront_distribution")) add("routes", arn, ["cloudfront:CreateInvalidation", "cloudfront:UpdateDistribution"]);
  for (const arn of arns("aws_sqs_queue")) add("queue", arn, ["sqs:SendMessage", "sqs:ReceiveMessage", "sqs:DeleteMessage"]);
  for (const arn of [...arns("aws_elasticache_replication_group"), ...arns("aws_elasticache_user")]) add("cache", arn, ["elasticache:Connect"]);
  for (const arn of arns("aws_ssm_parameter")) add("deployed image pointer", arn, ["ssm:GetParameter", "ssm:PutParameter"]);
  for (const arn of arns("aws_codebuild_project")) add("builds", arn, ["codebuild:StartBuild", "codebuild:UpdateProject", "codebuild:BatchGetBuilds"]);
  for (const role of a.roles) {
    add("role assumption", role.arn, ["sts:AssumeRole"]);
    add("role assumption", role.arn, ["iam:PassRole"], { "iam:PassedToService": "ecs-tasks.amazonaws.com" });
    add("role assumption", role.arn, ["iam:UpdateAssumeRolePolicy", "iam:PutRolePolicy"], { "iam:PermissionsBoundary": `arn:aws:iam::${t.accountId}:policy/ZenithAppBoundary` });
  }
  return out;
}
