/**
 * Operator-owned configuration of the managed workload account.
 *
 * Two variables. `ZENITH_MANAGED_AWS_ENABLED` must be exactly `on`. `ZENITH_MANAGED_AWS_TARGET` is the JSON printed by the
 * `zenith_managed_target` output of `deploy/managed-aws`, copied whole. Nothing in it is secret. The mode is ready only
 * when both are valid and the installation's AWS target policy (`ZENITH_BETA_AWS_*`) names the same accounts, region and
 * target. That policy is also what stops a customer connection from pointing at the workload account, so without it this
 * mode refuses. Every state but ready is reported with the reason and refuses all work.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { AWS_CONNECTION_REGIONS } from "@/lib/aws-bootstrap-input";
import { awsBetaTargetPolicy } from "@/lib/beta/aws-policy";
import { ManagedAwsError } from "./errors";

export const MANAGED_AWS_FLAG = "ZENITH_MANAGED_AWS_ENABLED";
export const MANAGED_AWS_TARGET = "ZENITH_MANAGED_AWS_TARGET";

const account = z.string().regex(/^\d{12}$/).refine(v => v !== "000000000000");
const domain = z.string().max(200).regex(/^(?=.{4,200}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,22}[a-z]$/);
const subnet = z.string().regex(/^subnet-[0-9a-f]{8,17}$/);
const securityGroup = z.string().regex(/^sg-[0-9a-f]{8,17}$/);
const arn = z.string().max(400).regex(/^arn:aws:[a-z0-9-]+:[a-z0-9-]*:\d{12}:[A-Za-z0-9/_+=.@:-]+$/);
const subnets = z.array(subnet).min(1).max(3).refine(v => new Set(v).size === v.length);

const targetSchema = z.strictObject({
  version: z.literal(1),
  managedTargetId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/),
  region: z.enum(AWS_CONNECTION_REGIONS),
  controlPlaneAccountId: account,
  workloadAccountId: account,
  operatorRoleArn: arn,
  /** Guards against another principal using our role by mistake; it is an identifier, not a credential. */
  operatorExternalId: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
  runBoundaryArn: arn,
  buildBoundaryArn: arn,
  vpcId: z.string().regex(/^vpc-[0-9a-f]{8,17}$/),
  appSubnetIds: subnets,
  buildSubnetIds: subnets,
  buildSecurityGroupId: securityGroup,
  endpointSecurityGroupId: securityGroup,
  loadBalancerSecurityGroupId: securityGroup,
  s3PrefixListId: z.string().regex(/^pl-[0-9a-f]{8,17}$/),
  loadBalancerArn: arn,
  httpsListenerArn: arn,
  appDomain: domain,
  controlPlaneDomain: domain,
  buildBucket: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
  /** The builder image, by digest, in the workload account's own registry. */
  builderImage: z.string().max(300),
  buildProxyUrl: z.string().regex(/^http:\/\/[a-z0-9][a-z0-9.-]{0,100}:\d{2,5}$/),
  /** Digest of the proxy's allowed hosts, recorded on every build receipt. */
  buildEgressDigest: z.string().regex(/^[0-9a-f]{64}$/),
});

export type ManagedAwsTargetConfig = z.infer<typeof targetSchema>;

export type ManagedAwsConfigState =
  | { state: "off" }
  | { state: "incomplete"; problems: string[] }
  | { state: "ready"; target: Readonly<ManagedAwsTargetConfig>; digest: string };

type Env = Readonly<Record<string, string | undefined>>;

const lastTwoLabels = (host: string): string => host.split(".").slice(-2).join(".");

function crossChecks(t: ManagedAwsTargetConfig): string[] {
  const out: string[] = [];
  const inAccount = (field: keyof ManagedAwsTargetConfig, pattern: RegExp) => {
    if (!pattern.test(t[field] as string)) out.push(`${field} does not belong to the workload account and region`);
  };
  const a = t.workloadAccountId, r = t.region;
  if (a === t.controlPlaneAccountId) out.push("workloadAccountId must differ from controlPlaneAccountId");
  inAccount("operatorRoleArn", new RegExp(`^arn:aws:iam::${a}:role/[A-Za-z0-9_-]{1,64}$`));
  inAccount("runBoundaryArn", new RegExp(`^arn:aws:iam::${a}:policy/[A-Za-z0-9_-]{1,128}$`));
  inAccount("buildBoundaryArn", new RegExp(`^arn:aws:iam::${a}:policy/[A-Za-z0-9_-]{1,128}$`));
  if (t.runBoundaryArn === t.buildBoundaryArn) out.push("runBoundaryArn and buildBoundaryArn must differ");
  inAccount("loadBalancerArn", new RegExp(`^arn:aws:elasticloadbalancing:${r}:${a}:loadbalancer/app/[A-Za-z0-9-]{1,32}/[0-9a-f]{16}$`));
  const lb = t.loadBalancerArn.split(":loadbalancer/")[1];
  if (!lb || !new RegExp(`^arn:aws:elasticloadbalancing:${r}:${a}:listener/${lb}/[0-9a-f]{16}$`).test(t.httpsListenerArn)) out.push("httpsListenerArn does not belong to loadBalancerArn");
  if (!new RegExp(`^${a}\\.dkr\\.ecr\\.${r}\\.amazonaws\\.com/[a-z0-9][a-z0-9/_-]{0,200}@sha256:[0-9a-f]{64}$`).test(t.builderImage)) out.push("builderImage must be pinned by digest in the workload account's registry");
  if (new Set([t.buildSecurityGroupId, t.endpointSecurityGroupId, t.loadBalancerSecurityGroupId]).size !== 3) out.push("the build, endpoint and load balancer security groups must differ");
  if (t.appSubnetIds.some(id => t.buildSubnetIds.includes(id))) out.push("builds and apps must use different subnets");
  // Conservative stand-in for the registrable domain: names that share their last two labels are refused even when the
  // Public Suffix List would separate them.
  if (lastTwoLabels(t.appDomain) === lastTwoLabels(t.controlPlaneDomain)) out.push("appDomain must be a separate registrable domain from controlPlaneDomain");
  return out;
}

/** Rotated in place by the operator without moving any environment, so they are not part of the placement digest. */
const REPLACEABLE = new Set<string>(["builderImage", "buildProxyUrl", "buildEgressDigest", "operatorExternalId"]);

/** Digest of WHERE environments live. A binding stores it, so moving the target refuses every existing binding. */
const placementDigest = (t: ManagedAwsTargetConfig): string =>
  createHash("sha256").update(JSON.stringify(Object.entries(t).filter(([k]) => !REPLACEABLE.has(k)).sort(([a], [b]) => (a < b ? -1 : 1)))).digest("hex");

export function readManagedAwsConfig(env: Env = process.env): ManagedAwsConfigState {
  const flag = env[MANAGED_AWS_FLAG]?.trim() ?? "";
  if (flag === "" || flag === "off") return { state: "off" };
  if (flag !== "on") return { state: "incomplete", problems: [`${MANAGED_AWS_FLAG} must be "on" or "off"`] };
  const raw = env[MANAGED_AWS_TARGET]?.trim();
  if (!raw) return { state: "incomplete", problems: [`${MANAGED_AWS_TARGET} is not set`] };
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return { state: "incomplete", problems: [`${MANAGED_AWS_TARGET} is not JSON`] }; }
  const parsed = targetSchema.safeParse(json);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map(i => i.code === "unrecognized_keys" ? "unknown field" : String(i.path[0] ?? "document")))].sort();
    return { state: "incomplete", problems: fields.map(f => `${MANAGED_AWS_TARGET}: ${f} is missing or invalid`) };
  }
  const problems = crossChecks(parsed.data).map(p => `${MANAGED_AWS_TARGET}: ${p}`);
  if (problems.length) return { state: "incomplete", problems };
  const policy = awsBetaTargetPolicy(env), t = parsed.data;
  const disagree = Object.entries({
    ZENITH_BETA_AWS_REGION: policy.region === t.region, ZENITH_BETA_AWS_CONTROL_ACCOUNT_ID: policy.controlPlaneAccountId === t.controlPlaneAccountId,
    ZENITH_BETA_AWS_MANAGED_ACCOUNT_ID: policy.managedWorkloadAccountId === t.workloadAccountId, ZENITH_BETA_AWS_MANAGED_TARGET_ID: policy.managedTargetId === t.managedTargetId,
  }).filter(([, same]) => !same).map(([name]) => `${name} is missing or differs from ${MANAGED_AWS_TARGET}`);
  if (disagree.length) return { state: "incomplete", problems: disagree };
  return { state: "ready", target: Object.freeze(parsed.data), digest: placementDigest(parsed.data) };
}

export function requireManagedAwsConfig(env: Env = process.env): Extract<ManagedAwsConfigState, { state: "ready" }> {
  const c = readManagedAwsConfig(env);
  if (c.state === "off") throw new ManagedAwsError("disabled", "Zenith Managed AWS is not available yet.");
  if (c.state === "incomplete") throw new ManagedAwsError("not_configured", `Zenith Managed AWS is not fully configured (${c.problems.join("; ")}).`);
  return c;
}

/** What product surfaces may show. Server-only: a client never decides this. */
export function managedAwsAvailability(env: Env = process.env): "coming_soon" | "available" {
  return readManagedAwsConfig(env).state === "ready" ? "available" : "coming_soon";
}
