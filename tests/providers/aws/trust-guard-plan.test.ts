import { describe, expect, it } from "vitest";
import { normalizePlan, type ShowJson } from "@/lib/tofu/plan";
import { TOFU_VERSION } from "@/lib/tofu/types";
import { assertPlanTrustPolicies, refusedRoleCreatingType, TrustPolicyRefusedError } from "@/lib/providers/aws/trust-guard";

const doc = (...Statement: unknown[]) => JSON.stringify({ Version: "2012-10-17", Statement });
const svc = (Service: string) => ({ Effect: "Allow", Principal: { Service }, Action: "sts:AssumeRole" });
const OK = doc(svc("lambda.amazonaws.com"));
const EVIL = doc({ Effect: "Allow", Principal: { AWS: "arn:aws:iam::999999999999:root" }, Action: "sts:AssumeRole" });
const OIDC = "arn:aws:iam::123456789012:oidc-provider/oidc.eks.us-east-1.amazonaws.com/id/ABCDEF0123456789ABCDEF0123456789";
const IRSA = doc({ Effect: "Allow", Principal: { Federated: OIDC }, Action: "sts:AssumeRoleWithWebIdentity" });

interface Rc { address: string; type: string; mode?: string; actions: string[]; before?: unknown; after?: unknown; after_unknown?: unknown; importing?: unknown }
const rc = (r: Rc) => ({
  address: r.address, mode: r.mode ?? "managed", type: r.type, name: "x", provider_name: "registry.opentofu.org/hashicorp/aws",
  change: { actions: r.actions, before: r.before ?? null, after: r.after ?? null, after_unknown: r.after_unknown ?? {}, before_sensitive: false, after_sensitive: {}, ...(r.importing ? { importing: r.importing } : {}) },
});
const show = (rcs: unknown[], configuration?: unknown) => ({ format_version: "1.2", terraform_version: TOFU_VERSION, resource_changes: rcs, ...(configuration ? { configuration } : {}) });
const normalize = (raw: unknown) => normalizePlan(raw as ShowJson, { configDigest: "c".repeat(64), lockDigest: "l".repeat(64), addressMap: {}, fingerprintKey: "k" });
const run = (raw: ReturnType<typeof show>) => {
  const plan = normalize(raw);
  return () => assertPlanTrustPolicies(plan, raw);
};
const role = (over: Partial<Rc> = {}) => rc({ address: "aws_iam_role.r", type: "aws_iam_role", actions: ["create"], after: { name: "r", assume_role_policy: OK }, ...over });

describe("plan-time trust guard over the raw plan", () => {
  it("accepts Zenith plans: services, IRSA, deletes, untouched no-ops and other resources", () => {
    expect(run(show([role(), role({ address: "aws_iam_role.i", after: { assume_role_policy: IRSA } }),
      role({ address: "aws_iam_role.d", actions: ["delete"], before: { assume_role_policy: EVIL }, after: null }),
      role({ address: "aws_iam_role.n", actions: ["no-op"], before: { assume_role_policy: EVIL }, after: { assume_role_policy: EVIL } }),
      rc({ address: "aws_s3_bucket.b", type: "aws_s3_bucket", actions: ["create"], after: { bucket: "b" } }),
      rc({ address: "aws_iam_role_policy.p", type: "aws_iam_role_policy", actions: ["create"], after: {} })]))).not.toThrow();
    expect(() => assertPlanTrustPolicies({ resourceChanges: [] }, { format_version: "1.2", terraform_version: TOFU_VERSION })).not.toThrow();
  });

  it("refuses a foreign trust on an UPDATE with no changed assume_role_policy leaf", () => {
    // Before and after trust are identical (an adopted role); only tags change, so the normalized plan has no trust leaf.
    const raw = show([role({ actions: ["update"], before: { assume_role_policy: EVIL, tags: {} }, after: { assume_role_policy: EVIL, tags: { a: "b" } } })]);
    expect(normalize(raw).resourceChanges[0]!.changes.some((c) => c.path === "assume_role_policy")).toBe(false);
    expect(run(raw)).toThrow(TrustPolicyRefusedError);
  });
  it("refuses imported roles, including a no-op import, and accepts a safe import", () => {
    expect(run(show([role({ actions: ["no-op"], before: { assume_role_policy: EVIL }, after: { assume_role_policy: EVIL }, importing: { id: "r" } })]))).toThrow(TrustPolicyRefusedError);
    expect(run(show([role({ actions: ["no-op"], before: { assume_role_policy: OK }, after: { assume_role_policy: OK }, importing: { id: "r" } })]))).not.toThrow();
  });
  it("covers roles in nested modules, indexed instances and replacements", () => {
    for (const address of ["module.a.module.b.aws_iam_role.r", "aws_iam_role.r[\"k\"]", "module.m[0].aws_iam_role.r[2]"]) {
      expect(run(show([role({ address, actions: ["delete", "create"], before: { assume_role_policy: OK }, after: { assume_role_policy: EVIL } })])), address).toThrow(TrustPolicyRefusedError);
    }
  });
  it("refuses missing, unparseable and unknown trust", () => {
    expect(run(show([role({ after: { name: "x" } })]))).toThrow(/no readable assume_role_policy/);
    expect(run(show([role({ after: { assume_role_policy: "{" } })]))).toThrow(TrustPolicyRefusedError);
    expect(run(show([role({ after: { assume_role_policy: "" } })]))).toThrow(TrustPolicyRefusedError);
    expect(run(show([role({ after: null })]))).toThrow(/not readable/);
    expect(run(show([role({ after: { name: "x" }, after_unknown: { assume_role_policy: true } })]))).toThrow(/not known until apply/);
  });
  it("refuses an unreadable plan", () => {
    const plan = normalize(show([]));
    expect(() => assertPlanTrustPolicies(plan, null)).toThrow(/could not be read/);
    expect(() => assertPlanTrustPolicies(plan, { resource_changes: "x" })).toThrow(/could not be read/);
  });
  it("refuses role-creating resource types Zenith never emits, including adopted ones", () => {
    for (const type of ["aws_iam_service_linked_role", "aws_iam_policy", "aws_cloudformation_stack", "aws_cloudcontrolapi_resource", "aws_ssoadmin_account_assignment", "aws_lambda_invocation", "awscc_iam_role", "aws_serverlessapplicationrepository_cloudformation_stack"]) {
      expect(refusedRoleCreatingType(type), type).toBeDefined();
      expect(run(show([rc({ address: `${type}.x`, type, actions: ["create"], after: {} })])), type).toThrow(TrustPolicyRefusedError);
      expect(run(show([rc({ address: `${type}.x`, type, actions: ["no-op"], after: {}, importing: { id: "x" } })])), `${type} import`).toThrow(TrustPolicyRefusedError);
      expect(run(show([rc({ address: `${type}.x`, type, actions: ["delete"], before: {} })])), `${type} delete`).not.toThrow();
    }
    for (const type of ["aws_iam_role", "aws_iam_role_policy", "aws_iam_role_policy_attachment", "aws_iam_instance_profile", "aws_iam_openid_connect_provider", "aws_iam_user", "aws_iam_user_policy", "aws_iam_access_key", "aws_lambda_function", "aws_kms_key", "random_id", "google_service_account"]) {
      expect(refusedRoleCreatingType(type), type).toBeUndefined();
    }
  });
});

describe("unknown-after-apply trust is always refused (configuration references prove no shape)", () => {
  const dataDoc = (statement: unknown[], extra: Record<string, unknown> = {}) => ({ address: "data.aws_iam_policy_document.r_trust", mode: "data", type: "aws_iam_policy_document", name: "r_trust", expressions: { statement, ...extra } });
  const roleCfg = (references: string[], address = "aws_iam_role.r") => ({ address, mode: "managed", type: "aws_iam_role", name: "r", expressions: { assume_role_policy: { references } } });
  const cfg = (...resources: unknown[]) => ({ root_module: { resources } });
  const unknownRole = (over: Partial<Rc> = {}) => role({ after: { name: "r" }, after_unknown: { assume_role_policy: true }, ...over });
  const serviceStmt = { effect: { constant_value: "Allow" }, actions: { constant_value: ["sts:AssumeRole"] }, principals: [{ type: { constant_value: "Service" }, identifiers: { constant_value: ["ecs-tasks.amazonaws.com"] } }] };
  const irsaStmt = { effect: { constant_value: "Allow" }, actions: { constant_value: ["sts:AssumeRoleWithWebIdentity"] }, principals: [{ type: { constant_value: "Federated" }, identifiers: { references: ["local.c_oidc_provider_arn"] } }] };
  const REFS = ["data.aws_iam_policy_document.r_trust.json", "data.aws_iam_policy_document.r_trust"];
  const provider = (actions: string[], after: Record<string, unknown>, unknown_: Record<string, unknown> = {}) => rc({ address: "aws_iam_openid_connect_provider.p", type: "aws_iam_openid_connect_provider", actions, after, after_unknown: unknown_ });
  const providerCfg = (references: string[]) => ({ address: "aws_iam_openid_connect_provider.p", mode: "managed", type: "aws_iam_openid_connect_provider", name: "p", expressions: { url: { references } } });

  it("refuses the shape the driver emits (first-time IRSA/service trust unknown in the same plan)", () => {
    expect(run(show([unknownRole()], cfg(roleCfg(REFS), dataDoc([serviceStmt]))))).toThrow(/not known until apply/);
    expect(run(show([unknownRole(), provider(["create"], {}, { url: true, arn: true })], cfg(roleCfg(REFS), dataDoc([irsaStmt]), providerCfg(["aws_eks_cluster.c.identity[0].oidc[0].issuer"]))))).toThrow(/not known until apply/);
  });
  it("refuses expressions that merely mention the document (function-wrapped, interpolated, conditional)", () => {
    // Every one of these has the same `references` list as a plain ${data...json}; only the shape differs, which the plan cannot show.
    for (const label of ["concat(evil, doc)", "replace(doc, a, b)", "jsonencode(merge(doc, evil))", "prefix${doc}suffix", "cond ? doc : evil", "local.indirect"]) {
      expect(run(show([unknownRole()], cfg(roleCfg(REFS), dataDoc([serviceStmt])))), label).toThrow(TrustPolicyRefusedError);
    }
    expect(run(show([unknownRole()], cfg(roleCfg([...REFS, "var.evil"]), dataDoc([serviceStmt]))))).toThrow(TrustPolicyRefusedError);
  });
  it("refuses local indirection, nested modules, and no-op or non-EKS providers", () => {
    expect(run(show([unknownRole()], cfg(roleCfg(["local.policy"]))))).toThrow(TrustPolicyRefusedError);
    expect(run(show([unknownRole({ address: "module.a.module.b.aws_iam_role.r" })], { root_module: { module_calls: { a: { module: { module_calls: { b: { module: { resources: [roleCfg(REFS), dataDoc([serviceStmt])] } } } } } } } }))).toThrow(TrustPolicyRefusedError);
    const base = cfg(roleCfg(REFS), dataDoc([irsaStmt]), providerCfg(["aws_eks_cluster.c.tags"]));
    expect(run(show([unknownRole(), provider(["no-op"], { url: "https://evil.example.com" })], base))).toThrow(TrustPolicyRefusedError);
    expect(run(show([unknownRole(), provider(["create"], { url: "https://evil.example.com" })], base))).toThrow(TrustPolicyRefusedError);
  });
  it("does not weaken known trust: a known safe policy still passes and a known foreign one is refused", () => {
    expect(run(show([role()]))).not.toThrow();
    expect(run(show([role({ after: { assume_role_policy: EVIL } })]))).toThrow(TrustPolicyRefusedError);
  });
});
