/** The switch, the operator configuration and the three-way target match: everything incomplete, missing or moved refuses. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { allowlistDigest } from "@/lib/execution/build-isolation";
import { DEFAULT_BUILD_EGRESS_HOSTS } from "@/lib/providers/aws/drivers/compute/codebuild-isolation";
import { managedAwsAvailability, readManagedAwsConfig, requireManagedAwsConfig } from "@/lib/managed-aws/config";
import { managedKey, managedNames } from "@/lib/managed-aws/names";
import { matchManagedTarget, reviewedTargetOf } from "@/lib/managed-aws/target";
import { A, B, bindingFor, CONTROL, env, operatorPolicies, POLICY, ready, TARGET, WORKLOAD } from "./_support/config";

describe("operator configuration", () => {
  it("stays off, and shown as coming soon, without the flag", () => {
    for (const e of [{}, { ZENITH_MANAGED_AWS_ENABLED: "" }, env({}, "off"), { ZENITH_MANAGED_AWS_TARGET: JSON.stringify(TARGET) }]) {
      expect(readManagedAwsConfig(e)).toEqual({ state: "off" });
      expect(managedAwsAvailability(e)).toBe("coming_soon");
      expect(() => requireManagedAwsConfig(e)).toThrow("not available yet");
    }
  });
  it("is available only with the flag and a complete target", () => {
    expect(managedAwsAvailability(env())).toBe("available");
    for (const flag of ["true", "1", "ON", "yes"]) expect(managedAwsAvailability(env({}, flag))).toBe("coming_soon");
    for (const raw of [undefined, "", "not json", "[]", "null"]) expect(managedAwsAvailability({ ZENITH_MANAGED_AWS_ENABLED: "on", ZENITH_MANAGED_AWS_TARGET: raw })).toBe("coming_soon");
  });
  it("refuses when any single field is missing, and names it", () => {
    for (const field of Object.keys(TARGET)) {
      const c = readManagedAwsConfig(env({ [field]: undefined }));
      expect(c.state, field).toBe("incomplete");
      if (c.state === "incomplete") expect(c.problems.join()).toContain(field);
    }
  });
  it.each<[string, Record<string, unknown>]>([
    ["unknown field", { extra: 1 }],
    ["one account for control plane and apps", { workloadAccountId: CONTROL }],
    ["role in another account", { operatorRoleArn: `arn:aws:iam::${CONTROL}:role/zenith-managed-operator` }],
    ["shared boundary", { buildBoundaryArn: TARGET.runBoundaryArn }],
    ["listener of another load balancer", { httpsListenerArn: TARGET.httpsListenerArn.replace("0123456789abcdef", "ffffffffffffffff") }],
    ["builder image by tag", { builderImage: TARGET.builderImage.split("@")[0] + ":latest" }],
    ["builder image from another registry", { builderImage: `docker.io/x/builder@sha256:${"b".repeat(64)}` }],
    ["builds and apps in one subnet", { buildSubnetIds: TARGET.appSubnetIds }],
    ["one security group for two purposes", { buildSecurityGroupId: TARGET.endpointSecurityGroupId }],
    ["apps under the control plane's domain", { appDomain: "apps.example.com" }],
    ["unsupported region", { region: "mars-1" }],
  ])("refuses %s", (_name, over) => { expect(readManagedAwsConfig(env(over)).state).toBe("incomplete"); });
  it("refuses when the installation's AWS target policy is missing or names something else", () => {
    for (const name of Object.keys(POLICY)) for (const value of [undefined, "", "333333333333"]) {
      const c = readManagedAwsConfig({ ...env(), [name]: value });
      expect(c, name).toMatchObject({ state: "incomplete", problems: [expect.stringContaining(name)] });
    }
  });
  it("shares the build allowlist, and its digest, with customer-account builds", () => {
    const tf = (name: string) => readFileSync(path.resolve(__dirname, `../../deploy/managed-aws/${name}.tf`), "utf8");
    const hosts = [...(/variable "build_allowed_hosts"[\s\S]*?default = \[([\s\S]*?)\]/.exec(tf("variables"))![1]).matchAll(/"([^"]+)"/g)].map(m => m[1]);
    expect(hosts).toEqual([...new Set(DEFAULT_BUILD_EGRESS_HOSTS)].sort());
    expect(tf("outputs")).toContain("sha256(jsonencode(sort(distinct(var.build_allowed_hosts))))");
    expect(allowlistDigest(hosts)).toBe(createHash("sha256").update(JSON.stringify([...hosts].sort())).digest("hex"));
  });
  it("takes exactly the fields the infrastructure prints", () => {
    const out = readFileSync(path.resolve(__dirname, "../../deploy/managed-aws/outputs.tf"), "utf8");
    const body = /output "zenith_managed_target"[\s\S]*?null : \{([\s\S]*?)\n {2}\}/.exec(out)![1];
    expect([...body.matchAll(/^ {4}(\w+) +=/gm)].map(m => m[1]).sort()).toEqual(Object.keys(TARGET).sort());
  });
});

describe("environment keys", () => {
  it("are fixed width and differ for every scope", () => {
    const keys = [managedKey("beta-1", A), managedKey("beta-1", B), managedKey("beta-2", A), managedKey("beta-1", { workspaceId: "ws_alpha", environmentId: "env_a1" }), managedKey("beta-1", { workspaceId: "ws_alphae", environmentId: "nv_a" })];
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) { expect(k).toMatch(/^zmt-[0-9a-f]{20}$/); expect(managedNames(k).targetGroup(65535).length).toBeLessThanOrEqual(32); }
    for (const bad of ["", "a*", "a/b", "a b", "${x}"]) expect(() => managedKey("beta-1", { workspaceId: bad, environmentId: "e" })).toThrow();
    expect(() => managedNames("zmt-*")).toThrow();
  });
});

describe("target match", () => {
  const base = () => ({ config: ready(), scope: A, reviewed: reviewedTargetOf(bindingFor(A)) as unknown, binding: bindingFor(A) });
  it("accepts agreement", () => { expect(matchManagedTarget(base()).names.key).toBe(managedKey("beta-1", A)); });
  it("refuses a missing binding or review", () => {
    for (const binding of [null, undefined]) expect(() => matchManagedTarget({ ...base(), binding })).toThrow("binding_unavailable");
    for (const reviewed of [undefined, null, {}, "x", { kind: "customer" }]) expect(() => matchManagedTarget({ ...base(), reviewed })).toThrow("refused");
  });
  it("refuses when any single binding field differs from the review", () => {
    const changed: Record<string, unknown> = { workspaceId: B.workspaceId, projectId: "proj_x", environmentId: "env_x", managedTargetId: "beta-2", accountId: CONTROL, region: "us-east-1", bindingVersion: 2, targetDigest: "0".repeat(64), resourceKey: managedKey("beta-1", B), state: "released" };
    expect(Object.keys(changed).sort()).toEqual(Object.keys(bindingFor(A)).sort());
    for (const [k, v] of Object.entries(changed)) expect(() => matchManagedTarget({ ...base(), binding: { ...bindingFor(A), [k]: v } as never }), k).toThrow("refused");
  });
  it("refuses when any single reviewed field differs from the binding", () => {
    for (const k of Object.keys(reviewedTargetOf(bindingFor(A)))) expect(() => matchManagedTarget({ ...base(), reviewed: { ...reviewedTargetOf(bindingFor(A)), [k]: "other" } }), k).toThrow("refused");
  });
  it("refuses another workspace's scope", () => { expect(() => matchManagedTarget({ ...base(), scope: B })).toThrow("refused"); });
  it("refuses existing bindings when the placement moves, not when the builder image is rotated", () => {
    expect(() => matchManagedTarget({ ...base(), config: ready({ vpcId: "vpc-0fffffffffffffff0" }) })).toThrow("operator_configuration_changed");
    expect(matchManagedTarget({ ...base(), config: ready({ builderImage: TARGET.builderImage.replace(/b{64}/, "c".repeat(64)) }) }).config.workloadAccountId).toBe(WORKLOAD);
  });
  it("accepts a draining binding for teardown only", () => {
    const binding = bindingFor(A, { state: "draining" });
    expect(() => matchManagedTarget({ ...base(), binding })).toThrow("refused");
    expect(matchManagedTarget({ ...base(), binding, phase: "teardown" }).names.key).toBe(binding.resourceKey);
    expect(() => matchManagedTarget({ ...base(), binding: bindingFor(A, { state: "released" }), phase: "teardown" })).toThrow("refused");
  });
});

describe("operator role policies", () => {
  it("fit the size IAM allows for a managed policy", () => {
    for (const name of ["operator-workload", "operator-platform", "run-boundary", "build-boundary"] as const) expect(JSON.stringify(operatorPolicies(name)).length, name).toBeLessThanOrEqual(6144);
  });
});
