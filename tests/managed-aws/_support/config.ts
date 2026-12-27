import { readFileSync } from "node:fs";
import path from "node:path";
import { readManagedAwsConfig, type ManagedAwsConfigState } from "@/lib/managed-aws/config";
import { managedKey, type ManagedScope } from "@/lib/managed-aws/names";
import { matchManagedTarget, reviewedTargetOf, type ManagedAwsBinding, type ManagedAwsTarget } from "@/lib/managed-aws/target";

export const WORKLOAD = "222222222222", CONTROL = "111111111111", REGION = "eu-west-1";
const elb = (kind: string) => `arn:aws:elasticloadbalancing:${REGION}:${WORKLOAD}:${kind}/app/zenith-managed-apps/0123456789abcdef`;

export const TARGET = {
  version: 1, managedTargetId: "beta-1", region: REGION, controlPlaneAccountId: CONTROL, workloadAccountId: WORKLOAD,
  operatorRoleArn: `arn:aws:iam::${WORKLOAD}:role/zenith-managed-operator`, operatorExternalId: "operator-external-id-0001",
  runBoundaryArn: `arn:aws:iam::${WORKLOAD}:policy/ZenithManagedRunBoundary`, buildBoundaryArn: `arn:aws:iam::${WORKLOAD}:policy/ZenithManagedBuildBoundary`,
  vpcId: "vpc-0123456789abcdef0", appSubnetIds: ["subnet-0aaaaaaaaaaaaaaa1", "subnet-0aaaaaaaaaaaaaaa2"], buildSubnetIds: ["subnet-0bbbbbbbbbbbbbbb1", "subnet-0bbbbbbbbbbbbbbb2"],
  buildSecurityGroupId: "sg-0bbbbbbbbbbbbbbbb", endpointSecurityGroupId: "sg-0eeeeeeeeeeeeeeee", loadBalancerSecurityGroupId: "sg-0aaaaaaaaaaaaaaaa", s3PrefixListId: "pl-0123abcd",
  loadBalancerArn: elb("loadbalancer"), httpsListenerArn: `${elb("listener")}/fedcba9876543210`, appDomain: "apps.example.net", controlPlaneDomain: "zenith.example.com",
  buildBucket: `zenith-managed-builds-${WORKLOAD}-${REGION}`, builderImage: `${WORKLOAD}.dkr.ecr.${REGION}.amazonaws.com/zenith-managed-platform/builder@sha256:${"b".repeat(64)}`,
  buildProxyUrl: "http://build-proxy.zenith-managed.internal:3128", buildEgressDigest: "e".repeat(64),
};
export const POLICY = { ZENITH_BETA_AWS_REGION: REGION, ZENITH_BETA_AWS_CONTROL_ACCOUNT_ID: CONTROL, ZENITH_BETA_AWS_MANAGED_ACCOUNT_ID: WORKLOAD, ZENITH_BETA_AWS_MANAGED_TARGET_ID: TARGET.managedTargetId };
export const env = (over: Record<string, unknown> = {}, flag = "on") => ({ ...POLICY, ZENITH_MANAGED_AWS_ENABLED: flag, ZENITH_MANAGED_AWS_TARGET: JSON.stringify({ ...TARGET, ...over }) });
export type Ready = Extract<ManagedAwsConfigState, { state: "ready" }>;
export function ready(over: Record<string, unknown> = {}): Ready {
  const c = readManagedAwsConfig(env(over));
  if (c.state !== "ready") throw new Error(JSON.stringify(c));
  return c;
}

export const A: ManagedScope = { workspaceId: "ws_alpha", projectId: "proj_a", environmentId: "env_a" };
export const B: ManagedScope = { workspaceId: "ws_beta", projectId: "proj_b", environmentId: "env_b" };

export const bindingFor = (scope: ManagedScope, over: Partial<ManagedAwsBinding> = {}): ManagedAwsBinding => ({
  ...scope, managedTargetId: TARGET.managedTargetId, accountId: WORKLOAD, region: REGION, bindingVersion: 1, targetDigest: ready().digest, resourceKey: managedKey(TARGET.managedTargetId, scope), state: "active", ...over,
});
export const targetFor = (scope: ManagedScope): ManagedAwsTarget => matchManagedTarget({ config: ready(), scope, reviewed: reviewedTargetOf(bindingFor(scope)), binding: bindingFor(scope) });

/** The operator role's two policies exactly as `deploy/managed-aws` attaches them, with this file's example values. */
export function operatorPolicies(name: "operator-workload" | "operator-platform" | "run-boundary" | "build-boundary"): { Statement: Record<string, unknown>[] } {
  const values: Record<string, string> = {
    account_id: WORKLOAD, region: REGION, managed_target_id: TARGET.managedTargetId, vpc_id: TARGET.vpcId, build_bucket_arn: `arn:aws:s3:::${TARGET.buildBucket}`,
    listener_arn: TARGET.httpsListenerArn, listener_rule_arn: TARGET.httpsListenerArn.replace(":listener/", ":listener-rule/"),
    platform_builder: `arn:aws:ecr:${REGION}:${WORKLOAD}:repository/zenith-managed-platform/builder`, run_boundary_arn: TARGET.runBoundaryArn, build_boundary_arn: TARGET.buildBoundaryArn,
  };
  const text = readFileSync(path.resolve(__dirname, `../../../deploy/managed-aws/policies/${name}.json.tftpl`), "utf8");
  return JSON.parse(text.replace(/(\$?)\$\{([^}]+)\}/g, (_, escaped: string, k: string) => {
    if (escaped) return `\${${k}}`;
    if (!(k in values)) throw new Error(`Template value ${k} is unknown.`);
    return values[k];
  }));
}
