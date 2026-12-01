/**
 * Trust-policy guard for IAM roles Zenith creates in a customer's AWS account.
 *
 * IAM has no condition key that restricts the CONTENT of a role trust policy, so the
 * deploy role's iam:CreateRole / iam:UpdateAssumeRolePolicy permissions cannot stop a
 * role trusted by an outside account. Zenith itself must therefore never emit or apply
 * one: this module is the single allow-list and validator, used at compile time (the
 * drivers) and at plan time (the OpenTofu plan inspector).
 *
 * Pure: no I/O. Messages quote only a truncated principal value.
 */

import { AWS_PARTITIONS, awsServicePrincipal } from "@/lib/credentials/aws/partition";
import { DriverCompileError } from "@/lib/providers/aws/drivers/shared/errors";

/**
 * Services Zenith trusts in a role trust policy (commercial names). Derived from the
 * drivers: lambda, ecs-tasks (task and exec roles), codebuild, ec2 (instances, EKS nodes),
 * events (ECS scheduled tasks), eks (cluster role), vpc-flow-logs (flow log delivery).
 * cloudfront and sns appear in the principal table but only in resource policies, never
 * in a trust policy, so they are deliberately absent.
 */
export const TRUST_SERVICES = ["lambda", "ecs-tasks", "codebuild", "ec2", "events", "eks", "vpc-flow-logs"] as const;

/** Every allowed service principal across the three partitions (e.g. `ec2.amazonaws.com.cn`). */
export const ALLOWED_TRUST_SERVICE_PRINCIPALS: ReadonlySet<string> = new Set(
  TRUST_SERVICES.flatMap((service) => AWS_PARTITIONS.map((partition) => awsServicePrincipal(partition, service))),
);

const ACTION_ASSUME = "sts:AssumeRole";
const ACTION_WEB_IDENTITY = "sts:AssumeRoleWithWebIdentity";

/**
 * The one Federated principal Zenith generates: the EKS cluster OIDC provider used for
 * IRSA. At compile time the ARN is a reference to a local value rendered by the driver.
 */
const EKS_OIDC_PROVIDER_ARN = /^arn:aws(?:-cn|-us-gov)?:iam::\d{12}:oidc-provider\/oidc\.eks\.[a-z0-9-]+\.amazonaws\.com(?:\.cn)?\/id\/[A-Fa-f0-9]{1,64}$/;
const TF_LOCAL_REF = /^\$\{local\.[A-Za-z0-9_-]+\}$/;

export interface TrustGuardOptions {
  /** Accept an unresolved Terraform `${local.x}` reference as the Federated OIDC provider (compile time only). */
  allowTerraformReferences?: boolean;
}

const list = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const shown = (v: unknown): string => (typeof v === "string" ? JSON.stringify(v.length > 80 ? `${v.slice(0, 77)}...` : v) : typeof v);

/** Violations of a trust policy (document object or JSON text). Empty means the policy is acceptable. */
export function validateTrustPolicy(policy: unknown, opts: TrustGuardOptions = {}): string[] {
  let doc: unknown = policy;
  if (typeof policy === "string") {
    try { doc = JSON.parse(policy); } catch { return ["the trust policy is not valid JSON"]; }
  }
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return ["the trust policy is not a JSON object"];
  const statements = list((doc as { Statement?: unknown }).Statement);
  if (statements.length === 0) return ["the trust policy has no statements"];

  const out: string[] = [];
  let allows = 0;
  statements.forEach((raw, i) => {
    const at = `statement ${i + 1}`;
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) { out.push(`${at} is not an object`); return; }
    const st = raw as Record<string, unknown>;
    if (st.NotPrincipal !== undefined) out.push(`${at} uses NotPrincipal`);
    if (st.NotAction !== undefined) out.push(`${at} uses NotAction`);
    // A plain Deny can only narrow trust; it is accepted (but never counts as trust).
    if (st.Effect === "Deny") return;
    if (st.Effect !== "Allow") { out.push(`${at} has an unknown Effect`); return; }
    allows += 1;

    const actions = list(st.Action);
    let federated = false;
    const p = st.Principal;
    if (p === undefined) { if (st.NotPrincipal === undefined) out.push(`${at} has no Principal`); }
    else if (typeof p === "string") out.push(`${at} trusts ${shown(p)} directly`);
    else if (p === null || typeof p !== "object" || Array.isArray(p)) out.push(`${at} has a malformed Principal`);
    else {
      const entries = Object.entries(p as Record<string, unknown>);
      if (entries.length === 0) out.push(`${at} has an empty Principal`);
      if (entries.length > 1 && entries.some(([t]) => t === "Federated")) out.push(`${at} mixes a federated principal with other principal types`);
      for (const [type, value] of entries) {
        const values = list(value);
        if (values.length === 0) out.push(`${at} has an empty ${shown(type)} principal`);
        if (type === "Service") {
          for (const v of values) if (typeof v !== "string" || !ALLOWED_TRUST_SERVICE_PRINCIPALS.has(v)) out.push(`${at} trusts service principal ${shown(v)} which is not approved`);
        } else if (type === "Federated") {
          federated = true;
          for (const v of values) {
            const ok = typeof v === "string" && (EKS_OIDC_PROVIDER_ARN.test(v) || (opts.allowTerraformReferences === true && TF_LOCAL_REF.test(v)));
            if (!ok) out.push(`${at} trusts federated principal ${shown(v)} which is not a Zenith EKS OIDC provider`);
          }
        } else out.push(`${at} trusts a ${shown(type)} principal; only approved services are allowed`);
      }
    }

    if (actions.length === 0) out.push(`${at} has no Action`);
    for (const a of actions) {
      const ok = typeof a === "string" && (federated ? a === ACTION_WEB_IDENTITY : a === ACTION_ASSUME);
      if (!ok) out.push(`${at} grants action ${shown(a)}, which is not permitted for its principal`);
    }
  });
  if (allows === 0) out.push("the trust policy has no Allow statement");
  return out;
}

/** Compile-time form: throws the driver compile error before anything is planned. */
export function assertTrustPolicy(policy: unknown, address: string, opts: TrustGuardOptions = {}): void {
  const violations = validateTrustPolicy(policy, opts);
  if (violations.length > 0) throw new DriverCompileError("policy_refused", address, `IAM role trust policy refused: ${violations.slice(0, 3).join("; ")}.`);
}

/* --------------------------------- plan time -------------------------------- */

/** The slice of a normalized plan change the plan-time check reads. */
export interface TrustPlanChange {
  address: string;
  type: string;
  action: string;
  changes: readonly { path: string; after: unknown }[];
}

export class TrustPolicyRefusedError extends Error {
  readonly code = "trust_policy_refused";
  constructor(message: string) { super(message); this.name = "TrustPolicyRefusedError"; }
}

/**
 * IAM resource types Zenith drivers emit. None of them can set a role trust policy
 * except aws_iam_role (checked field by field below).
 */
const EMITTED_IAM_TYPES: ReadonlySet<string> = new Set([
  "aws_iam_role", "aws_iam_role_policy", "aws_iam_role_policy_attachment", "aws_iam_instance_profile",
  "aws_iam_openid_connect_provider", "aws_iam_user", "aws_iam_user_policy", "aws_iam_access_key",
]);

/**
 * AWS resource families that can create an IAM role or rewrite a role trust policy as a side
 * effect (CloudFormation and Cloud Control create arbitrary IAM roles, SSO assignments provision
 * roles, Roles Anywhere and service-linked roles create roles, Lambda invocation, SSM automation
 * and Service Catalog run arbitrary provisioning). Zenith drivers never emit them; the plan is
 * refused rather than allowed to pass unchecked. Every other `aws_iam_*` type a driver does not
 * emit is refused too, so a new role-creating IAM resource fails closed.
 */
const ROLE_CREATING_PREFIXES: readonly string[] = [
  "aws_cloudformation_", "aws_cloudcontrolapi_", "aws_serverlessapplicationrepository_", "aws_servicecatalog_",
  "aws_ssoadmin_", "aws_rolesanywhere_", "aws_controltower_", "aws_lambda_invocation", "aws_ssm_automation",
  "aws_ssm_association", "aws_ssm_document", "awscc_",
];

/** Why a resource type may not appear in a Zenith plan, or undefined when it is not a role-creating type. */
export function refusedRoleCreatingType(type: string): string | undefined {
  if (type.startsWith("aws_iam_") && !EMITTED_IAM_TYPES.has(type)) return "an IAM resource type Zenith does not manage";
  if (ROLE_CREATING_PREFIXES.some((p) => type.startsWith(p))) return "a resource type that can create IAM roles or change role trust";
  return undefined;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const SAFE_ACTIONS: ReadonlySet<string> = new Set(["delete", "read", "no-op"]);
const EKS_OIDC_ISSUER = /^https:\/\/oidc\.eks\.[a-z0-9-]+\.amazonaws\.com(?:\.cn)?\/id\/[A-Fa-f0-9]{1,64}$/;

interface RawChange { address: string; type: string; mode: string; actions: string[]; imported: boolean; change: Record<string, unknown> }

function rawChanges(raw: unknown): RawChange[] | undefined {
  if (!isObj(raw)) return undefined;
  if (raw.resource_changes === undefined) return [];
  if (!Array.isArray(raw.resource_changes)) return undefined;
  const out: RawChange[] = [];
  for (const rc of raw.resource_changes as unknown[]) {
    if (!isObj(rc) || typeof rc.address !== "string" || typeof rc.type !== "string" || !isObj(rc.change)) return undefined;
    const actions = Array.isArray(rc.change.actions) ? rc.change.actions.filter((a): a is string => typeof a === "string") : [];
    out.push({
      address: typeof rc.deposed === "string" && rc.deposed ? `${rc.address} (deposed ${rc.deposed})` : rc.address,
      type: rc.type, mode: typeof rc.mode === "string" ? rc.mode : "managed", actions,
      imported: rc.change.importing !== undefined && rc.change.importing !== null, change: rc.change,
    });
  }
  return out;
}

/** The change creates, updates, replaces or imports the object (anything but a plain delete, read or no-op). */
const mutating = (rc: RawChange): boolean => rc.imported || rc.actions.length === 0 || rc.actions.some((a) => !SAFE_ACTIONS.has(a));

/* ---- proof for a trust policy that is only known after apply (configuration trace) ---- */

const LOCAL_REF = /^local\.[A-Za-z0-9_-]+$/;

/** Split `module.a[0].module.b.aws_x.y[1]` into its module path and the module-relative resource address. */
function splitAddress(address: string): { modules: string[]; local: string } {
  const modules: string[] = [];
  let rest = address;
  for (;;) {
    const m = /^module\.([^.\[]+)(?:\[[^\]]*\])?\.(.+)$/.exec(rest);
    if (!m) break;
    modules.push(m[1]!);
    rest = m[2]!;
  }
  return { modules, local: rest.replace(/\[[^\]]*\]$/, "") };
}

function configResource(raw: Record<string, unknown>, modules: readonly string[], local: string): Record<string, unknown> | undefined {
  let mod: unknown = isObj(raw.configuration) ? raw.configuration.root_module : undefined;
  for (const name of modules) {
    const calls = isObj(mod) ? mod.module_calls : undefined;
    const call = isObj(calls) ? calls[name] : undefined;
    mod = isObj(call) ? call.module : undefined;
  }
  const resources = isObj(mod) && Array.isArray(mod.resources) ? mod.resources : [];
  return resources.find((r): r is Record<string, unknown> => isObj(r) && r.address === local);
}

const refsOf = (expr: unknown): string[] | undefined => (isObj(expr) && Array.isArray(expr.references) && expr.references.every((r) => typeof r === "string") ? (expr.references as string[]) : undefined);
const constOf = (expr: unknown): unknown => (isObj(expr) ? expr.constant_value : undefined);
const asList = (v: unknown): unknown[] | undefined => (typeof v === "string" ? [v] : Array.isArray(v) ? v : undefined);

/** Undefined when the unknown trust is proven to render only approved principals; otherwise the reason it is not. */
function proveUnknownTrust(raw: Record<string, unknown>, rc: RawChange, all: readonly RawChange[]): string | undefined {
  const { modules, local } = splitAddress(rc.address);
  const role = configResource(raw, modules, local);
  const refs = role && isObj(role.expressions) ? refsOf(role.expressions.assume_role_policy) : undefined;
  if (!refs || refs.length === 0) return "its trust policy is not known until apply and is not built from a reviewable policy document";
  const labels = new Set<string>();
  for (const r of refs) {
    const m = /^data\.aws_iam_policy_document\.([A-Za-z0-9_-]+)(?:\.json)?$/.exec(r);
    if (!m) return "its trust policy is not known until apply and depends on something other than an IAM policy document";
    labels.add(m[1]!);
  }
  if (labels.size !== 1) return "its trust policy is not known until apply and combines several documents";
  const doc = configResource(raw, modules, `data.aws_iam_policy_document.${[...labels][0]}`);
  const dx = doc && isObj(doc.expressions) ? doc.expressions : undefined;
  if (!dx || !Array.isArray(dx.statement) || dx.statement.length === 0) return "its trust policy document could not be read from the plan configuration";
  for (const k of ["source_policy_documents", "override_policy_documents", "source_json", "override_json"]) {
    if (dx[k] !== undefined) return "its trust policy document is layered from other documents";
  }
  let federated = false;
  for (const st of dx.statement as unknown[]) {
    if (!isObj(st) || st.not_principals !== undefined || st.not_actions !== undefined) return "its trust policy document uses a negated principal or action";
    const effect = constOf(st.effect);
    if (effect !== undefined && effect !== "Allow") return "its trust policy document has a non-Allow statement that cannot be verified";
    const principals = Array.isArray(st.principals) ? st.principals : [];
    if (principals.length === 0) return "its trust policy document has a statement without principals";
    let stFederated = false;
    for (const pr of principals) {
      const type = isObj(pr) ? constOf(pr.type) : undefined;
      const ids = isObj(pr) ? asList(constOf(pr.identifiers)) : undefined;
      if (type === "Service" && ids && ids.length > 0 && ids.every((v) => typeof v === "string" && ALLOWED_TRUST_SERVICE_PRINCIPALS.has(v))) continue;
      const idRefs = isObj(pr) ? refsOf(pr.identifiers) : undefined;
      if (type === "Federated" && idRefs && idRefs.length > 0 && idRefs.every((r) => LOCAL_REF.test(r))) { stFederated = true; continue; }
      return "its trust policy document trusts a principal that is not an approved service or EKS OIDC provider";
    }
    const actions = asList(constOf(st.actions));
    const wanted = stFederated ? ACTION_WEB_IDENTITY : ACTION_ASSUME;
    if (!actions || actions.length === 0 || !actions.every((a) => a === wanted) || (stFederated && principals.length !== 1)) return "its trust policy document grants an action not permitted for its principal";
    federated ||= stFederated;
  }
  if (federated) {
    // The federated ARN is a Terraform local; every OIDC provider this plan touches must be an EKS issuer.
    for (const p of all) {
      if (p.type !== "aws_iam_openid_connect_provider" || p.mode !== "managed" || !mutating(p)) continue;
      const url = isObj(p.change.after) ? p.change.after.url : undefined;
      const unknownUrl = isObj(p.change.after_unknown) && p.change.after_unknown.url === true;
      if (typeof url === "string" && !unknownUrl) {
        if (!EKS_OIDC_ISSUER.test(url)) return "the plan creates an OIDC provider that is not an EKS cluster issuer";
        continue;
      }
      const ps = splitAddress(p.address);
      const cfg = configResource(raw, ps.modules, ps.local);
      const urlRefs = cfg && isObj(cfg.expressions) ? refsOf(cfg.expressions.url) : undefined;
      if (!urlRefs || urlRefs.length === 0 || !urlRefs.every((r) => /^aws_eks_cluster\.[A-Za-z0-9_-]+(\.|$)/.test(r))) return "the plan creates an OIDC provider whose issuer is not an EKS cluster";
    }
  }
  return undefined;
}

function checkRole(raw: Record<string, unknown>, rc: RawChange, all: readonly RawChange[], opts: TrustGuardOptions): void {
  const after = isObj(rc.change.after) ? rc.change.after : undefined;
  if (!after) throw new TrustPolicyRefusedError(`Refusing ${rc.address}: the role's planned state is not readable, so its trust policy cannot be verified.`);
  const unknown = isObj(rc.change.after_unknown) && rc.change.after_unknown.assume_role_policy === true;
  if (unknown) {
    const why = proveUnknownTrust(raw, rc, all);
    if (why !== undefined) throw new TrustPolicyRefusedError(`Refusing ${rc.address}: ${why}, so it cannot be verified.`);
    return;
  }
  const value = after.assume_role_policy;
  if (typeof value !== "string" && !isObj(value)) throw new TrustPolicyRefusedError(`Refusing ${rc.address}: the role has no readable assume_role_policy.`);
  const violations = validateTrustPolicy(value, opts);
  if (violations.length > 0) throw new TrustPolicyRefusedError(`Refusing ${rc.address}: trust policy not allowed (${violations.slice(0, 3).join("; ")}).`);
}

/**
 * Plan-time trust guard over the raw `tofu show -json` plan (the inspector receives it; nothing
 * from it leaves this function except truncated principal values in a refusal). Fails closed:
 *  - every create / update / replace / import of an aws_iam_role, in the root or any module, has its
 *    AFTER-state assume_role_policy evaluated whether or not that attribute changed (an update or an
 *    imported role keeps its existing trust, which the after state carries);
 *  - a trust that is unknown until apply is refused unless the plan configuration proves it is built
 *    only from approved Zenith principals (the IRSA exemption is the same validator as at compile time);
 *  - role-creating or trust-rewriting resource types Zenith never emits are refused;
 *  - an unreadable plan is refused.
 * Plain deletes, reads and untouched no-ops are skipped.
 */
export function assertPlanTrustPolicies(plan: { resourceChanges: readonly TrustPlanChange[] }, raw: unknown, opts: TrustGuardOptions = {}): void {
  for (const rc of plan.resourceChanges) {
    if (SAFE_ACTIONS.has(rc.action)) continue;
    const why = refusedRoleCreatingType(rc.type);
    if (why) throw new TrustPolicyRefusedError(`Refusing ${rc.address}: ${rc.type} is ${why}.`);
  }
  const changes = rawChanges(raw);
  if (!changes) throw new TrustPolicyRefusedError("Refusing the plan: its detail could not be read, so IAM role trust cannot be verified.");
  const root = raw as Record<string, unknown>;
  for (const rc of changes) {
    if (rc.mode !== "managed" || !mutating(rc)) continue;
    const why = refusedRoleCreatingType(rc.type);
    if (why) throw new TrustPolicyRefusedError(`Refusing ${rc.address}: ${rc.type} is ${why}.`);
    if (rc.type === "aws_iam_role") checkRole(root, rc, changes, opts);
  }
  // Every mutating normalized role change must appear in the raw plan (guards a normalizer/raw mismatch).
  const seen = new Set(changes.filter(mutating).map((c) => c.address));
  for (const rc of plan.resourceChanges) {
    if (rc.type === "aws_iam_role" && !SAFE_ACTIONS.has(rc.action) && !seen.has(rc.address)) throw new TrustPolicyRefusedError(`Refusing ${rc.address}: the role is missing from the plan detail.`);
  }
}
