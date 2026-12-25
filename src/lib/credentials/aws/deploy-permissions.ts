/**
 * What the deploy role may do, read back from the customer's account and compared with what a deploy needs.
 *
 * Read, with the bootstrap's own read permission: the three roles' trust policies, every policy on the deploy role and
 * the six workload boundary policies. Then, offline:
 *
 *  - missing:   an action the compiler needs (`compiler-actions.ts`) that no usable Allow grants, or that a Deny blocks;
 *  - excessive: access a deploy never needs and a customer should not hand out (see `FORBIDDEN_ACTIONS`), role creation
 *               without the permissions boundary, policies Zenith does not know, a trust policy open to every principal;
 *  - boundaries: whether the policies that bound workload roles exist and are the expected ones.
 *
 * Why readback and not `iam:SimulatePrincipalPolicy`: the simulator needs an exact resource and every condition value for
 * each of about 250 actions, so a wrong guess would report a working role as broken, and the permission to call it lets the
 * observe role query any principal in the account. Readback answers from the policy text and needs access to Zenith's own
 * bootstrap roles only.
 *
 * What it does not see: organization service control policies, resource policies, and whether every resource pattern
 * matches. A condition or a role-wide Deny it does not recognise counts against the action, never for it.
 */
import { createHash } from "node:crypto";
import {
  GetPolicyCommand, GetPolicyVersionCommand, GetRoleCommand, GetRolePolicyCommand, IAMClient, ListAttachedRolePoliciesCommand, ListRolePoliciesCommand, type Role,
} from "@aws-sdk/client-iam";
import { canonical } from "@/lib/controlplane/digest";
import type { AwsConnectionConfig, AwsSession } from "@/lib/credentials/types";
import { parseRoleArn } from "./arn";
import { preflightAwsBootstrap } from "./bootstrap-preflight";
import { COMPILER_RESOURCE_ACTIONS, COMPILER_RUNTIME_ACTIONS, usedActionsForResourceTypes, usedRuntimeActions } from "./compiler-actions";
import { actionMatches, allowedActionsOf, diffAgainstCompilerActions, type UsedAction } from "./least-privilege";
import { AWS_ROLE_BOUNDARIES, awsBootstrapContextForConnection, resolveAwsRoleBoundaries, type AwsRoleFamily } from "./naming";

/** Raise when the evaluation gets stricter: older results stop counting. */
export const AWS_DEPLOY_CHECK_VERSION = 1;
/** A result this old no longer lets a connection deploy; verify again. */
export const AWS_DEPLOY_CHECK_TTL_SEC = 7 * 24 * 60 * 60;

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
/** Changes whenever Zenith needs different actions, so a result from an older release stops counting. */
export const DEPLOY_REQUIREMENTS_DIGEST = sha(canonical({ resources: COMPILER_RESOURCE_ACTIONS, runtime: COMPILER_RUNTIME_ACTIONS }));

export type ExcessCode =
  /** grants an action no deploy needs that would let it create identities, read secrets or leave the account */
  | "forbidden_action"
  /** allows a whole service, or everything */
  | "whole_service"
  /** Allow with NotAction or NotResource */
  | "broad_statement"
  /** can create or extend a role without Zenith's permissions boundary */
  | "role_without_boundary"
  /** can hand any role to an AWS service */
  | "pass_any_role"
  /** a managed policy that is not part of the bootstrap is attached */
  | "unknown_policy"
  /** a sensitive write action nothing in Zenith uses */
  | "unneeded_sensitive_action"
  /** the trust policy names every AWS principal */
  | "wildcard_principal";

export interface ExcessFinding { readonly code: ExcessCode; readonly subject: string }
export type BoundaryState = "present" | "missing" | "unexpected" | "unreadable";

export interface DeployPermissionReport {
  readonly outcome: "passed" | "failed" | "inconclusive";
  /** why nothing could be concluded */
  readonly unreadable?: "access_denied" | "unavailable" | "malformed";
  readonly missing: readonly UsedAction[];
  /** needed only by features this bootstrap leaves off; `via` names the resource types */
  readonly optional: readonly UsedAction[];
  readonly excessive: readonly ExcessFinding[];
  readonly boundaries: Readonly<Partial<Record<AwsRoleFamily, BoundaryState>>>;
  /** the customer's own permissions boundary on the deploy role: it may block actions the policies allow */
  readonly cappedBy?: string;
  /** environment tag patterns the deploy role is limited to; `*` means all */
  readonly environments: readonly string[];
  readonly requirementsDigest: string;
  /** identifies the exact policies and trust documents that were read */
  readonly policyVersion?: string;
}

/** Any Allow that covers one of these is excessive, whatever its conditions. */
const FORBIDDEN_ACTIONS = [
  "iam:CreateUser", "iam:CreateAccessKey", "iam:CreateLoginProfile", "iam:AttachUserPolicy", "iam:PutUserPolicy", "iam:AddUserToGroup",
  "iam:CreatePolicyVersion", "iam:SetDefaultPolicyVersion", "iam:DeleteRolePermissionsBoundary", "iam:CreateOpenIDConnectProvider", "iam:CreateSAMLProvider",
  "sts:AssumeRole", "secretsmanager:GetSecretValue", "kms:PutKeyPolicy", "organizations:LeaveOrganization", "account:CloseAccount", "cloudtrail:StopLogging", "cloudtrail:DeleteTrail",
] as const;
/** Role changes that must carry the workload boundary condition. */
const BOUNDED_ACTIONS = ["iam:CreateRole", "iam:PutRolePolicy", "iam:AttachRolePolicy", "iam:PutRolePermissionsBoundary"] as const;

/** Features the customer turns on in the bootstrap, or that the customer's stack owns. Off is not a fault. */
const OPTIONAL_RESOURCE_TYPES: ReadonlySet<string> = new Set(["aws_route53_record", "aws_iam_openid_connect_provider"]);
const STATE_KMS_ACTIONS: ReadonlySet<string> = new Set(["kms:Decrypt", "kms:GenerateDataKey"]);

/** Conditions a Zenith deploy request satisfies. An Allow with any other condition does not count as a grant. */
const MET_CONDITIONS: ReadonlySet<string> = new Set([
  "aws:requesttag/zenith:managed", "aws:resourcetag/zenith:managed", "aws:requesttag/zenith:environment", "aws:resourcetag/zenith:environment",
  "ec2:createaction", "ec2:encrypted", "eks:authenticationmode", "eks:bootstrapclustercreatoradminpermissions", "s3:resourceaccount", "kms:grantisforawsresource",
  "iam:permissionsboundary", "iam:policyarn", "iam:passedtoservice", "iam:awsservicename",
]);
const POSITIVE_OPERATORS: ReadonlySet<string> = new Set(["StringEquals", "StringEqualsIgnoreCase", "StringLike", "Bool", "ArnEquals", "ArnLike"]);
const ENVIRONMENT_KEYS: ReadonlySet<string> = new Set(["aws:requesttag/zenith:environment", "aws:resourcetag/zenith:environment"]);

interface PolicyStatement {
  Effect: "Allow" | "Deny";
  Action?: string | string[];
  NotAction?: string | string[];
  Resource?: string | string[];
  NotResource?: string | string[];
  Principal?: unknown;
  Condition?: Record<string, Record<string, unknown>>;
}
export interface DeployPolicySnapshot {
  /** role name to trust statements */
  readonly trust: Readonly<Record<string, readonly PolicyStatement[]>>;
  readonly policies: readonly { readonly id: string; readonly version: string; readonly statements: readonly PolicyStatement[] }[];
  readonly unknownPolicies: readonly string[];
  /** a permissions boundary the customer put on the deploy role; the bootstrap sets none */
  readonly deployRoleBoundary?: string;
  readonly boundaries: Readonly<Partial<Record<AwsRoleFamily, BoundaryState>>>;
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string");
class Malformed extends Error {}

/** One decode only: GetRole and GetPolicyVersion return RFC 3986 text, some SDK paths already decoded it. */
export function parsePolicyStatements(raw: unknown): PolicyStatement[] {
  if (typeof raw !== "string" || raw.length > 131_072) throw new Malformed();
  let doc: unknown;
  try { doc = JSON.parse(raw.trimStart().startsWith("{") ? raw : decodeURIComponent(raw)); } catch { throw new Malformed(); }
  const found = (doc as { Statement?: unknown } | null)?.Statement;
  const list = Array.isArray(found) ? found : [found];
  for (const s of list as (PolicyStatement | undefined)[]) {
    if (!s || typeof s !== "object" || (s.Effect !== "Allow" && s.Effect !== "Deny")) throw new Malformed();
  }
  return list as PolicyStatement[];
}

/* ---------------------------------- evaluate --------------------------------- */

const covers = (s: PolicyStatement, action: string): boolean =>
  s.Action !== undefined ? strings(s.Action).some((p) => p === "*" || actionMatches(p, action)) : s.NotAction !== undefined && !strings(s.NotAction).some((p) => p === "*" || actionMatches(p, action));

function conditions(s: PolicyStatement): { operator: string; key: string; values: string[] }[] {
  return Object.entries(s.Condition ?? {}).flatMap(([operator, keys]) => Object.entries(keys ?? {}).map(([key, value]) => ({ operator, key: key.toLowerCase(), values: strings(value) })));
}
const usable = (s: PolicyStatement): boolean => conditions(s).every((c) => POSITIVE_OPERATORS.has(c.operator) && MET_CONDITIONS.has(c.key));
const everywhere = (s: PolicyStatement): boolean => s.Resource !== undefined && strings(s.Resource).includes("*");
/** A Deny that applies to every resource, unless it only fires when a Zenith condition is NOT met. */
const blocks = (s: PolicyStatement): boolean =>
  everywhere(s) && !(conditions(s).length > 0 && conditions(s).every((c) => /^(StringNot|ArnNot)/.test(c.operator) && MET_CONDITIONS.has(c.key)));

const wildcardPrincipal = (principal: unknown): boolean =>
  principal === "*" || (typeof principal === "object" && principal !== null && Object.values(principal).some((v) => strings(v).includes("*")));

/** Pure and offline. */
export function evaluateDeployPolicies(snapshot: DeployPolicySnapshot, config: AwsConnectionConfig): DeployPermissionReport {
  const statements = snapshot.policies.flatMap((p) => p.statements);
  const allows = statements.filter((s) => s.Effect === "Allow");
  const denies = statements.filter((s) => s.Effect === "Deny");
  const needed = [...usedActionsForResourceTypes(Object.keys(COMPILER_RESOURCE_ACTIONS)).used, ...usedRuntimeActions()];

  const missing = new Map<string, Set<string>>();
  const optional = new Map<string, Set<string>>();
  for (const { action, via } of needed) {
    if (allows.some((s) => covers(s, action) && usable(s)) && !denies.some((s) => covers(s, action) && blocks(s))) continue;
    for (const type of via) {
      const off = OPTIONAL_RESOURCE_TYPES.has(type) || (type.startsWith("runtime:") && STATE_KMS_ACTIONS.has(action) && !config.stateKmsKeyArn);
      const into = off ? optional : missing;
      into.set(action, (into.get(action) ?? new Set()).add(type));
    }
  }
  const list = (m: Map<string, Set<string>>): UsedAction[] => [...m].sort(([a], [b]) => a.localeCompare(b)).map(([action, via]) => ({ action, via: [...via].sort() }));

  const excessive = new Map<string, ExcessFinding>();
  const flag = (code: ExcessCode, subject: string) => excessive.set(`${code} ${subject}`, { code, subject });
  const boundaries = new Set(Object.values(resolveAwsRoleBoundaries(awsBootstrapContextForConnection(config))));
  for (const s of allows) {
    if (s.NotAction !== undefined || s.NotResource !== undefined) flag("broad_statement", s.NotAction !== undefined ? "NotAction" : "NotResource");
    for (const pattern of strings(s.Action)) if (pattern === "*" || /^[A-Za-z0-9-]+:\*+$/.test(pattern)) flag("whole_service", pattern === "*" ? "AWS" : pattern.split(":")[0]);
    for (const action of FORBIDDEN_ACTIONS) if (covers(s, action)) flag("forbidden_action", action);
    for (const action of BOUNDED_ACTIONS) {
      if (!covers(s, action)) continue;
      const bound = conditions(s).filter((c) => c.key === "iam:permissionsboundary" && c.operator === "StringEquals");
      if (!bound.some((c) => c.values.length > 0 && c.values.every((v) => boundaries.has(v)))) flag("role_without_boundary", action);
    }
    if (covers(s, "iam:PassRole") && !strings(s.Resource).every((r) => /^arn:[^:]+:iam::\d{12}:role\/zenith-/.test(r))) flag("pass_any_role", "iam:PassRole");
  }
  // `service:*` and a bare `*` are reported above; the diff accepts only well-formed action patterns.
  const patterns = [...new Set(allows.flatMap((s) => allowedActionsOf({ Statement: s })))].filter((a) => /^[A-Za-z0-9-]+:[A-Za-z0-9*?]+$/.test(a));
  const reported = [...excessive.values()].filter((f) => f.code === "forbidden_action").map((f) => f.subject);
  for (const pattern of diffAgainstCompilerActions(patterns, needed).unusedSensitive) if (!reported.some((a) => actionMatches(pattern, a))) flag("unneeded_sensitive_action", pattern);
  for (const arn of snapshot.unknownPolicies) flag("unknown_policy", arn);
  for (const [name, trust] of Object.entries(snapshot.trust)) if (trust.some((s) => s.Effect === "Allow" && wildcardPrincipal(s.Principal))) flag("wildcard_principal", name);

  const environments = [...new Set(allows.flatMap(conditions).filter((c) => ENVIRONMENT_KEYS.has(c.key)).flatMap((c) => c.values))].sort();
  const states = Object.values(snapshot.boundaries);
  const boundaryFault = states.includes("missing") || states.includes("unexpected");
  const incomplete = !!snapshot.deployRoleBoundary || states.includes("unreadable") || states.length < Object.keys(AWS_ROLE_BOUNDARIES).length;
  const report = {
    missing: list(missing), optional: list(optional), excessive: [...excessive.values()], boundaries: snapshot.boundaries, environments,
    ...(snapshot.deployRoleBoundary ? { cappedBy: snapshot.deployRoleBoundary } : {}),
    requirementsDigest: DEPLOY_REQUIREMENTS_DIGEST, policyVersion: `sha256:${sha(canonical({ trust: snapshot.trust, policies: [...snapshot.policies].sort((a, b) => a.id.localeCompare(b.id)), boundaries: snapshot.boundaries, cap: snapshot.deployRoleBoundary ?? null }))}`,
  };
  if (missing.size || excessive.size || boundaryFault) return { outcome: "failed", ...report };
  return incomplete ? { outcome: "inconclusive", ...(states.includes("unreadable") ? { unreadable: "access_denied" as const } : {}), ...report } : { outcome: "passed", ...report };
}

/* ------------------------------------ read ----------------------------------- */

const unread = (unreadable: NonNullable<DeployPermissionReport["unreadable"]>): DeployPermissionReport =>
  ({ outcome: "inconclusive", unreadable, missing: [], optional: [], excessive: [], boundaries: {}, environments: [], requirementsDigest: DEPLOY_REQUIREMENTS_DIGEST });

/** Managed policy names the CloudFormation template and the OpenTofu module attach to the deploy role. */
function knownPolicy(arn: string, config: AwsConnectionConfig): boolean {
  const suffix = config.bootstrapNameSuffix ?? "";
  const name = new RegExp(`^arn:aws:iam::${config.accountId}:policy/(.+)$`).exec(arn)?.[1];
  if (!name || !name.endsWith(suffix)) return false;
  return /^(ZenithObservePolicy|ZenithDeploy(Network|Balancing|Compute|Data|Edge|State|Iam|EdgeDns\d{1,2}))$/.test(name.slice(0, name.length - suffix.length));
}

async function snapshotDeployRole(session: AwsSession, config: AwsConnectionConfig, signal: AbortSignal): Promise<DeployPolicySnapshot> {
  const iam = session.client(IAMClient);
  const options = { abortSignal: signal };
  const role = async (arn: string): Promise<Role> => {
    const found = (await iam.send(new GetRoleCommand({ RoleName: parseRoleArn(arn)!.name }), options)).Role;
    if (!found || found.Arn !== arn) throw new Malformed();
    return found;
  };
  const deployName = parseRoleArn(config.deployRoleArn)!.name;
  const roles = await Promise.all([...new Set([config.observeRoleArn, config.deployRoleArn, ...(config.secretWriterRoleArn ? [config.secretWriterRoleArn] : [])])].map(role));
  const trust = Object.fromEntries(roles.map((r) => [r.RoleName!, parsePolicyStatements(r.AssumeRolePolicyDocument)]));

  const attached: string[] = [];
  const inline: string[] = [];
  for (let Marker: string | undefined, page = 0; page === 0 || Marker; page++) {
    const out = await iam.send(new ListAttachedRolePoliciesCommand({ RoleName: deployName, Marker }), options);
    for (const p of out.AttachedPolicies ?? []) attached.push(p.PolicyArn ?? "");
    Marker = out.IsTruncated ? out.Marker : undefined;
    if (page > 5) throw new Malformed();
  }
  for (let Marker: string | undefined, page = 0; page === 0 || Marker; page++) {
    const out = await iam.send(new ListRolePoliciesCommand({ RoleName: deployName, Marker }), options);
    inline.push(...(out.PolicyNames ?? []));
    Marker = out.IsTruncated ? out.Marker : undefined;
    if (page > 5) throw new Malformed();
  }
  const known = attached.filter((arn) => knownPolicy(arn, config));
  const managed = await Promise.all(known.map(async (arn) => {
    const version = (await iam.send(new GetPolicyCommand({ PolicyArn: arn }), options)).Policy?.DefaultVersionId;
    if (!version) throw new Malformed();
    const doc = (await iam.send(new GetPolicyVersionCommand({ PolicyArn: arn, VersionId: version }), options)).PolicyVersion?.Document;
    return { id: arn, version, statements: parsePolicyStatements(doc) };
  }));
  const own = await Promise.all(inline.map(async (name) =>
    ({ id: `inline:${name}`, version: "inline", statements: parsePolicyStatements((await iam.send(new GetRolePolicyCommand({ RoleName: deployName, PolicyName: name }), options)).PolicyDocument) })));
  const cap = roles.find((r) => r.Arn === config.deployRoleArn)?.PermissionsBoundary?.PermissionsBoundaryArn;

  const families = (await preflightAwsBootstrap(session, config, { workspaceId: "bootstrap", environmentId: "bootstrap", roleArns: [] })).families;
  const state = { readback_compatible: "present", needs_stack_upgrade: "missing", migration_required: "unexpected", conflict: "unexpected", unavailable: "unreadable" } as const;
  return {
    trust, policies: [...managed, ...own], unknownPolicies: attached.filter((arn) => !known.includes(arn)), ...(cap ? { deployRoleBoundary: cap } : {}),
    boundaries: Object.fromEntries(families.map((f) => [f.family, state[f.status]])),
  };
}

/** Never throws and never reports provider text. Anything it cannot read makes the result inconclusive, which does not deploy. */
export async function checkDeployPermissions(session: AwsSession, config: AwsConnectionConfig): Promise<DeployPermissionReport> {
  try {
    return evaluateDeployPolicies(await snapshotDeployRole(session, config, AbortSignal.timeout(45_000)), config);
  } catch (error) {
    if (error instanceof Malformed) return unread("malformed");
    const name = error instanceof Error ? error.name : "";
    return unread(name === "AccessDenied" || name === "AccessDeniedException" ? "access_denied" : "unavailable");
  }
}

/* ---------------------------------- wording ---------------------------------- */

const UPDATE_STACK = "Update your Zenith bootstrap stack to the current template, then verify again.";
const some = (items: readonly string[], max = 4): string => items.slice(0, max).join(", ") + (items.length > max ? ` and ${items.length - max} more` : "");

const EXCESS_TEXT: Record<ExcessCode, (subjects: string) => string> = {
  forbidden_action: (s) => `it allows ${s}`,
  whole_service: (s) => `it allows every action in ${s}`,
  broad_statement: () => "it has an Allow statement written with NotAction or NotResource",
  role_without_boundary: (s) => `it allows ${s} without Zenith's permissions boundary`,
  pass_any_role: () => "it can pass roles that are not named zenith-*",
  unknown_policy: (s) => `it has a policy that is not part of the Zenith bootstrap (${s})`,
  unneeded_sensitive_action: (s) => `it allows ${s}, which Zenith never uses`,
  wildcard_principal: (s) => `the trust policy of ${s} allows every AWS principal`,
};

/** One or two sentences a customer can act on; undefined when the check passed. */
export function deployPermissionProblem(report: DeployPermissionReport): string | undefined {
  if (report.outcome === "passed") return undefined;
  const parts: string[] = [];
  for (const code of Object.keys(EXCESS_TEXT) as ExcessCode[]) {
    const subjects = report.excessive.filter((f) => f.code === code).map((f) => f.subject);
    if (subjects.length) parts.push(EXCESS_TEXT[code](some(subjects)));
  }
  const text: string[] = [];
  if (parts.length) text.push(`The deploy role has more access than Zenith accepts: ${some(parts, 3)}. Remove that access.`);
  if (report.missing.length) text.push(`The deploy role cannot do everything a deploy needs. Not allowed: ${some(report.missing.map((m) => m.action))}.`);
  const gone = Object.entries(report.boundaries).filter(([, s]) => s === "missing" || s === "unexpected").map(([f]) => AWS_ROLE_BOUNDARIES[f as AwsRoleFamily].policyName);
  if (gone.length) text.push(`These permissions boundaries are missing or changed: ${some(gone)}.`);
  if (text.length) return `${text.join(" ")} ${UPDATE_STACK}`;
  if (report.cappedBy) return `The deploy role has a permissions boundary that is not part of the Zenith bootstrap (${report.cappedBy}), so Zenith cannot tell whether a deploy would work. Remove it from the deploy role, then verify again.`;
  if (report.unreadable === "access_denied") return `Zenith is not allowed to read its own bootstrap roles, so it cannot tell whether a deploy would work. ${UPDATE_STACK}`;
  return "Zenith could not read the deploy role's permissions. Nothing was changed; verify again in a few minutes.";
}
