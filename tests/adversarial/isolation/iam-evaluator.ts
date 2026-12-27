/**
 * An offline IAM policy evaluator for two-workspace isolation proofs.
 *
 * It follows AWS's documented evaluation logic for the constructs Zenith generates and THROWS on anything
 * else, so a policy it cannot judge fails a test instead of being counted as safe.
 *
 * Modelled
 *   - explicit Deny in any policy wins (identity, permissions boundary, session, resource policy);
 *   - one account: identity Allow, limited by the boundary and the session policy, OR a resource-policy Allow;
 *   - two accounts: the identity side AND the resource policy must both allow;
 *   - role assumption: the trust policy must name the caller; naming an account root delegates to that
 *     account's identity policies; federated and service principals match exactly;
 *   - Action/NotAction, Resource/NotResource, the String, Arn, Bool, Numeric and Null operators, `IfExists`,
 *     `ForAllValues`, `ForAnyValue`, and how each treats an absent key;
 *   - a condition key the request did not state is an error, not a silent "absent": a denial can therefore never
 *     rest on a context value the test forgot. State `null` for a key AWS would not send.
 *
 * Deliberately generous to the attacker, because these tests prove refusals
 *   - an Allow's resource pattern matches as one string (`*` crosses `:`), a Deny's segment by segment;
 *   - a same-account resource-policy Allow is taken to bypass the boundary and the session policy, which AWS
 *     does only for some principal forms.
 *
 * NOT modelled: service control and resource control policies, VPC endpoint policies, S3 ACLs and access
 * points, KMS key policies and grants, ECS/CodeBuild service behaviour, eventual consistency, policy variables
 * (`${aws:…}` throws) and NotPrincipal (throws). Nothing here is evidence that AWS enforces the result.
 */
import { asList, iamGlob, type Statement } from "../../credentials/cfn";

export type ContextValue = string | string[] | null;
export type Context = Readonly<Record<string, ContextValue>>;

export type Caller =
  | { type: "AWS"; arn: string }
  | { type: "Service"; service: string }
  | { type: "Federated"; provider: string };

export interface Principal {
  arn: string;
  identity: readonly Statement[];
  boundary?: readonly Statement[];
  session?: readonly Statement[];
}

export interface Request { action: string; resource: string; resourceAccount: string; context: Context }

export interface Decision {
  allowed: boolean;
  reason: "allowed" | "explicit_deny" | "no_identity_allow" | "outside_boundary" | "outside_session" | "no_resource_policy" | "not_trusted";
}

export class UnmodelledPolicyError extends Error {}

const accountOf = (arn: string): string => arn.split(":")[4] ?? "";

/** ARN operators compare the six colon-separated parts one by one. */
function arnMatches(pattern: string, value: string): boolean {
  if (pattern === "*") return true;
  const split = (s: string): string[] => { const parts = s.split(":"); return [...parts.slice(0, 5), parts.slice(5).join(":")]; };
  const p = split(pattern), v = split(value);
  return p.length === v.length && p.every((part, i) => iamGlob(part, v[i]));
}

const noVariables = (pattern: string): string => {
  if (pattern.includes("${")) throw new UnmodelledPolicyError(`policy variable in ${JSON.stringify(pattern.slice(0, 120))}`);
  return pattern;
};

type Test = (pattern: string, value: string) => boolean;
const OPERATORS: Readonly<Record<string, { test: Test; negated?: true }>> = {
  StringEquals: { test: (p, v) => p === v },
  StringNotEquals: { test: (p, v) => p === v, negated: true },
  StringEqualsIgnoreCase: { test: (p, v) => p.toLowerCase() === v.toLowerCase() },
  StringLike: { test: iamGlob },
  StringNotLike: { test: iamGlob, negated: true },
  ArnEquals: { test: arnMatches },
  ArnLike: { test: arnMatches },
  ArnNotEquals: { test: arnMatches, negated: true },
  ArnNotLike: { test: arnMatches, negated: true },
  Bool: { test: (p, v) => p.toLowerCase() === v.toLowerCase() },
  NumericLessThan: { test: (p, v) => Number(v) < Number(p) },
  NumericGreaterThanEquals: { test: (p, v) => Number(v) >= Number(p) },
};

function contextValue(context: Context, key: string): string[] | undefined {
  const found = Object.keys(context).find((k) => k.toLowerCase() === key.toLowerCase());
  if (found === undefined) throw new UnmodelledPolicyError(`the request does not state the condition key ${key}`);
  const value = context[found];
  return value === null ? undefined : asList(value);
}

export function conditionHolds(condition: Statement["Condition"], context: Context): boolean {
  return Object.entries(condition ?? {}).every(([rawOperator, entries]) => {
    const set = /^(ForAllValues|ForAnyValue):/.exec(rawOperator)?.[1];
    const named = set ? rawOperator.slice(set.length + 1) : rawOperator;
    const ifExists = named.endsWith("IfExists");
    const name = ifExists ? named.slice(0, -"IfExists".length) : named;
    return Object.entries(entries).every(([key, expected]) => {
      const actual = contextValue(context, key);
      const patterns = asList(expected as string | string[]).map((p) => noVariables(String(p)));
      if (name === "Null") return patterns.some((p) => (p === "true") === (actual === undefined));
      const operator = OPERATORS[name];
      if (!operator) throw new UnmodelledPolicyError(`condition operator ${rawOperator}`);
      if (actual === undefined) return set === "ForAllValues" || (set === undefined && (ifExists || operator.negated === true));
      const holds = (value: string): boolean => patterns.some((p) => operator.test(p, value)) !== (operator.negated === true);
      if (set === "ForAllValues") return actual.every(holds);
      if (set === "ForAnyValue") return actual.some(holds);
      if (actual.length !== 1) throw new UnmodelledPolicyError(`${key} has several values but ${rawOperator} is single-valued`);
      return holds(actual[0]);
    });
  });
}

function actionMatches(st: Statement, action: string): boolean {
  const hit = (patterns: unknown): boolean => asList(patterns as string | string[]).some((p) => iamGlob(noVariables(p).toLowerCase(), action.toLowerCase()));
  if (st.NotAction !== undefined) return !hit(st.NotAction);
  if (st.Action === undefined) throw new UnmodelledPolicyError("statement without Action or NotAction");
  return hit(st.Action);
}

function resourceMatches(st: Statement, resource: string): boolean {
  const deny = st.Effect === "Deny";
  const generous = (p: string): boolean => iamGlob(noVariables(p), resource);
  const strict = (p: string): boolean => arnMatches(noVariables(p), resource);
  if (st.NotResource !== undefined) return !asList(st.NotResource as string | string[]).some(deny ? generous : strict);
  if (st.Resource === undefined) throw new UnmodelledPolicyError("statement without Resource or NotResource");
  return asList(st.Resource).some(deny ? strict : generous);
}

const applies = (st: Statement, effect: Statement["Effect"], r: Request): boolean =>
  st.Effect === effect && actionMatches(st, r.action) && resourceMatches(st, r.resource) && conditionHolds(st.Condition, r.context);
const some = (policy: readonly Statement[] | undefined, effect: Statement["Effect"], r: Request): boolean => (policy ?? []).some((st) => applies(st, effect, r));

/** "named": this exact caller; "account": its whole account; undefined: not at all. */
export function principalMatch(principal: unknown, caller: Caller): "named" | "account" | undefined {
  if (principal === undefined) throw new UnmodelledPolicyError("resource policy statement without Principal");
  if (principal === "*") return "named";
  const values = asList((principal as Record<string, string | string[]>)[caller.type]).map(noVariables);
  if (caller.type === "Service") return values.includes(caller.service) ? "named" : undefined;
  if (caller.type === "Federated") return values.includes(caller.provider) ? "named" : undefined;
  if (values.includes("*") || values.includes(caller.arn)) return "named";
  const account = accountOf(caller.arn);
  return values.some((v) => v === account || new RegExp(`^arn:aws[a-z-]*:iam::${account}:root$`).test(v)) ? "account" : undefined;
}

/** Statements of a resource policy that name the caller, as identity-shaped statements. */
function addressed(policy: readonly Statement[], caller: Caller): Statement[] {
  return policy.filter((st) => {
    if (st.NotPrincipal !== undefined) throw new UnmodelledPolicyError("NotPrincipal");
    return principalMatch(st.Principal, caller) !== undefined;
  });
}

/** May `principal` perform `request`, given the policy attached to the resource itself? */
export function authorize(principal: Principal, request: Request, resourcePolicy: readonly Statement[] = []): Decision {
  const onResource = addressed(resourcePolicy, { type: "AWS", arn: principal.arn });
  if ([principal.identity, principal.boundary, principal.session, onResource].some((p) => some(p, "Deny", request))) return { allowed: false, reason: "explicit_deny" };
  const resourceAllows = some(onResource, "Allow", request);
  const sameAccount = accountOf(principal.arn) === request.resourceAccount;
  if (sameAccount && resourceAllows) return { allowed: true, reason: "allowed" };
  if (!some(principal.identity, "Allow", request)) return { allowed: false, reason: "no_identity_allow" };
  if (principal.boundary && !some(principal.boundary, "Allow", request)) return { allowed: false, reason: "outside_boundary" };
  if (principal.session && !some(principal.session, "Allow", request)) return { allowed: false, reason: "outside_session" };
  if (!sameAccount && !resourceAllows) return { allowed: false, reason: "no_resource_policy" };
  return { allowed: true, reason: "allowed" };
}

export interface Role { arn: string; trust: readonly Statement[] }

/** May `caller` assume `role`? An IAM caller brings its policies; services and OIDC tokens have none. */
export function assumeRole(caller: Caller, role: Role, action: string, context: Context, policies?: Principal): Decision {
  const request: Request = { action, resource: role.arn, resourceAccount: accountOf(role.arn), context };
  let trusted: "named" | "account" | undefined;
  for (const st of role.trust) {
    if (st.NotPrincipal !== undefined) throw new UnmodelledPolicyError("NotPrincipal in a trust policy");
    const match = principalMatch(st.Principal, caller);
    if (!match || !actionMatches(st, action) || !conditionHolds(st.Condition, context)) continue;
    if (st.Effect === "Deny") return { allowed: false, reason: "explicit_deny" };
    trusted = trusted === "named" ? "named" : match;
  }
  if (!trusted) return { allowed: false, reason: "not_trusted" };
  if (caller.type !== "AWS") return { allowed: true, reason: "allowed" };
  if (!policies) throw new UnmodelledPolicyError("an IAM caller needs its policies");
  // Trust that names a same-account role is enough on its own; otherwise the caller's own policies must allow it too.
  if (trusted === "named" && accountOf(caller.arn) === request.resourceAccount) return some(policies.identity, "Deny", request) ? { allowed: false, reason: "explicit_deny" } : { allowed: true, reason: "allowed" };
  return authorize(policies, { ...request, resourceAccount: accountOf(caller.arn) });
}
