/** The evaluator's own semantics. The two-workspace proofs are only worth what these rules are worth. */
import { describe, expect, it } from "vitest";
import type { Statement } from "../../credentials/cfn";
import { assumeRole, authorize, conditionHolds, type Principal, type Request } from "./iam-evaluator";

const A = "111111111111", B = "222222222222";
const role = (over: Partial<Principal> = {}): Principal => ({ arn: `arn:aws:iam::${A}:role/a`, identity: [], ...over });
const read = (over: Partial<Request> = {}): Request => ({ action: "s3:GetObject", resource: "arn:aws:s3:::bucket/x", resourceAccount: A, context: {}, ...over });
const allow: Statement = { Effect: "Allow", Action: "s3:GetObject", Resource: "arn:aws:s3:::bucket/*" };
const deny: Statement = { Effect: "Deny", Action: "s3:*", Resource: "arn:aws:s3:::bucket/*" };

describe("policy evaluation order", () => {
  it("denies by default and allows on an identity Allow in the same account", () => {
    expect(authorize(role(), read())).toEqual({ allowed: false, reason: "no_identity_allow" });
    expect(authorize(role({ identity: [allow] }), read())).toEqual({ allowed: true, reason: "allowed" });
  });
  it.each(["identity", "boundary", "session"] as const)("an explicit Deny in the %s policy beats every Allow", (where) => {
    const p = role({ identity: [allow], boundary: [allow], session: [allow] });
    expect(authorize({ ...p, [where]: [allow, deny] }, read(), [{ ...allow, Principal: "*" }]).reason).toBe("explicit_deny");
  });
  it("an explicit Deny in the resource policy beats an identity Allow", () => {
    expect(authorize(role({ identity: [allow] }), read(), [{ ...deny, Principal: "*" }]).reason).toBe("explicit_deny");
  });
  it("the boundary and the session policy limit but never grant", () => {
    expect(authorize(role({ boundary: [allow], session: [allow] }), read()).reason).toBe("no_identity_allow");
    expect(authorize(role({ identity: [allow], boundary: [] }), read()).reason).toBe("outside_boundary");
    expect(authorize(role({ identity: [allow], boundary: [allow], session: [] }), read()).reason).toBe("outside_session");
  });
  it("across accounts both sides must allow; in one account the resource policy is enough", () => {
    const other = read({ resourceAccount: B });
    const grant: Statement = { ...allow, Principal: { AWS: `arn:aws:iam::${A}:role/a` } };
    expect(authorize(role({ identity: [allow] }), other).reason).toBe("no_resource_policy");
    expect(authorize(role(), other, [grant]).reason).toBe("no_identity_allow");
    expect(authorize(role({ identity: [allow] }), other, [grant]).allowed).toBe(true);
    expect(authorize(role(), read(), [grant]).allowed).toBe(true);
    expect(authorize(role(), read(), [{ ...allow, Principal: { AWS: `arn:aws:iam::${A}:role/b` } }]).allowed).toBe(false);
  });
  it("honours NotAction and NotResource", () => {
    const except: Statement = { Effect: "Allow", NotAction: ["iam:*"], Resource: "*" };
    expect(authorize(role({ identity: [except] }), read()).allowed).toBe(true);
    expect(authorize(role({ identity: [except] }), read({ action: "iam:PassRole" })).allowed).toBe(false);
    const denyRest: Statement = { Effect: "Deny", Action: "*", NotResource: "arn:aws:s3:::bucket/*" };
    expect(authorize(role({ identity: [{ Effect: "Allow", Action: "*", Resource: "*" }, denyRest] }), read({ resource: "arn:aws:s3:::other/x" })).reason).toBe("explicit_deny");
  });
});

describe("conditions", () => {
  const holds = (operator: string, expected: unknown, actual: string | string[] | null) => conditionHolds({ [operator]: { "aws:Key": expected } }, { "aws:key": actual });
  it.each([
    ["StringEquals", "a", "a", true], ["StringEquals", "a", "b", false], ["StringEquals", "a", null, false], ["StringEquals", ["a", "b"], "b", true],
    ["StringNotEquals", "a", "b", true], ["StringNotEquals", ["a", "b"], "b", false], ["StringNotEquals", "a", null, true],
    ["StringEqualsIfExists", "a", null, true], ["StringLike", "zenith-*", "zenith-x", true], ["StringLike", "zenith-*", "other", false],
    ["ArnLike", "arn:aws:iam::*:role/zenith-*-build", "arn:aws:iam::1:role/zenith-a-build", true],
    ["ArnLike", "arn:aws:iam::1:*", "arn:aws:iam::2:role/x", false], ["ArnNotLike", "arn:aws:iam::1:role/x", null, true],
    ["Bool", "false", "true", false], ["NumericLessThan", "1.2", "1.1", true], ["Null", "true", null, true], ["Null", "true", "x", false],
    ["ForAllValues:StringEquals", ["a", "b"], ["a", "c"], false], ["ForAllValues:StringEquals", ["a"], null, true], ["ForAnyValue:StringEquals", ["a"], ["c", "a"], true], ["ForAnyValue:StringEquals", ["a"], null, false],
  ] as const)("%s %j against %j is %s", (operator, expected, actual, result) => {
    expect(holds(operator, expected, actual as string | string[] | null)).toBe(result);
  });
  it("refuses to guess: unknown operators, unstated keys, policy variables, NotPrincipal", () => {
    expect(() => holds("DateLessThan", "x", "y")).toThrow(/condition operator/);
    expect(() => conditionHolds({ StringEquals: { "aws:Missing": "x" } }, {})).toThrow(/does not state the condition key aws:Missing/);
    expect(() => authorize(role({ identity: [{ ...allow, Resource: "arn:aws:s3:::${aws:username}/*" }] }), read())).toThrow(/policy variable/);
    expect(() => authorize(role(), read(), [{ ...allow, NotPrincipal: "*" }])).toThrow(/NotPrincipal/);
  });
});

describe("role assumption", () => {
  const target = (principal: unknown, Condition?: Statement["Condition"]) => ({ arn: `arn:aws:iam::${B}:role/t`, trust: [{ Effect: "Allow" as const, Principal: principal, Action: "sts:AssumeRole", ...(Condition ? { Condition } : {}) }] });
  const caller = { type: "AWS" as const, arn: `arn:aws:iam::${A}:role/a` };
  const may: Statement = { Effect: "Allow", Action: "sts:AssumeRole", Resource: "*" };
  it("needs trust and, across accounts, the caller's own permission", () => {
    expect(assumeRole(caller, target({ Service: "ecs-tasks.amazonaws.com" }), "sts:AssumeRole", {}, role({ identity: [may] })).reason).toBe("not_trusted");
    expect(assumeRole(caller, target({ AWS: `arn:aws:iam::${A}:root` }), "sts:AssumeRole", {}, role()).allowed).toBe(false);
    expect(assumeRole(caller, target({ AWS: `arn:aws:iam::${A}:root` }), "sts:AssumeRole", {}, role({ identity: [may] })).allowed).toBe(true);
  });
  it("matches a service principal and its source conditions exactly", () => {
    const service = { type: "Service" as const, service: "codebuild.amazonaws.com" };
    const t = target({ Service: "codebuild.amazonaws.com" }, { StringEquals: { "aws:SourceAccount": B } });
    expect(assumeRole(service, t, "sts:AssumeRole", { "aws:SourceAccount": B }).allowed).toBe(true);
    expect(assumeRole(service, t, "sts:AssumeRole", { "aws:SourceAccount": A }).allowed).toBe(false);
  });
});
