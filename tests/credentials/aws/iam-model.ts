/**
 * Mocked IAM that answers with the policies the CloudFormation template would create, evaluated for one connection.
 * Tests change a copy of the documents to model a customer who edited them. No AWS account is contacted.
 */
import {
  GetPolicyCommand, GetPolicyVersionCommand, GetRoleCommand, GetRolePolicyCommand, IAMClient, ListAttachedRolePoliciesCommand, ListRolePoliciesCommand, NoSuchEntityException,
} from "@aws-sdk/client-iam";
import type { AwsConnectionConfig } from "@/lib/credentials/types";
import { TEMPLATE_PATH } from "../../../deploy/aws/tools/generate-tofu-policies";
import { loadTemplate, makeEvaluator, resolveResource } from "../cfn";

export interface Doc { Version: string; Statement: Record<string, unknown>[] }
export interface IamModel {
  roles: Record<string, { trust: Doc; boundary?: string; attached: string[]; inline: Record<string, Doc> }>;
  policies: Record<string, Doc>;
  /** operations that fail, by command name */
  errors: Record<string, Error>;
}
export const iamError = (name: string): Error => Object.assign(new Error("synthetic IAM answer"), { name });

export function bootstrapIam(config: AwsConnectionConfig, params: Record<string, string | string[]> = {}): IamModel {
  const template = loadTemplate(TEMPLATE_PATH);
  const trust: Record<string, string> = config.mode === "aws_assume_role"
    ? { ZenithPrincipalArn: "arn:aws:iam::999999999999:role/ZenithControlPlane", ExternalId: config.externalId! }
    : { ZenithIssuerHost: "zenith.test/api/oidc", ZenithOidcSubject: "zenith:ws:ws_1:conn:conn_1" };
  const ev = makeEvaluator(template, { pseudo: { partition: "aws", accountId: config.accountId, region: config.region }, params: { NameSuffix: config.bootstrapNameSuffix ?? "", ...trust, ...params } });
  const model: IamModel = { roles: {}, policies: {}, errors: {} };
  const arnOf: Record<string, string> = {};
  for (const [logicalId, resource] of Object.entries(template.Resources)) {
    if (resource.Type !== "AWS::IAM::ManagedPolicy") continue;
    const props = resolveResource(template, ev, logicalId);
    if (!props) continue;
    arnOf[logicalId] = `arn:aws:iam::${config.accountId}:policy/${String(props.ManagedPolicyName)}`;
    model.policies[arnOf[logicalId]] = structuredClone(props.PolicyDocument) as Doc;
  }
  for (const [logicalId, arn] of [["ObserveRole", config.observeRoleArn], ["DeployRole", config.deployRoleArn], ["SecretWriterRole", config.secretWriterRoleArn]] as const) {
    if (!arn) continue;
    const props = resolveResource(template, ev, logicalId)!;
    const attached = ((template.Resources[logicalId].Properties?.ManagedPolicyArns ?? []) as { Ref: string }[]).map((p) => arnOf[p.Ref]);
    const doc = props.AssumeRolePolicyDocument;
    model.roles[arn] = { trust: structuredClone(typeof doc === "string" ? JSON.parse(doc) : doc) as Doc, attached, inline: {} };
  }
  return model;
}

/** Serve `model` (read live, so a test may keep changing it). */
export function serveIam(iam: { on: unknown }, model: IamModel): void {
  const on = (command: unknown, reply: (input: Record<string, string>) => unknown) => {
    const name = (command as { name: string }).name;
    (iam as { on(c: unknown): { callsFake(fn: (input: never) => unknown): unknown } }).on(command).callsFake((input: Record<string, string>) => { if (model.errors[name]) throw model.errors[name]; return reply(input); });
  };
  const encoded = (doc: Doc) => encodeURIComponent(JSON.stringify(doc));
  const role = (name: string) => Object.entries(model.roles).find(([arn]) => arn.endsWith(`/${name}`)) ?? missing();
  const missing = (): never => { throw new NoSuchEntityException({ $metadata: {}, message: "synthetic" }); };
  on(GetRoleCommand, ({ RoleName }) => {
    const [arn, r] = role(RoleName);
    return { Role: { Arn: arn, RoleName, Path: "/", RoleId: "AROA12345678901234567", CreateDate: new Date(0), AssumeRolePolicyDocument: encoded(r.trust), ...(r.boundary ? { PermissionsBoundary: { PermissionsBoundaryType: "PermissionsBoundaryPolicy", PermissionsBoundaryArn: r.boundary } } : {}) } };
  });
  // Two pages, so a reader that stops at the first one misses policies.
  on(ListAttachedRolePoliciesCommand, ({ RoleName, Marker }) => {
    const all = role(RoleName)[1].attached.map((PolicyArn) => ({ PolicyArn, PolicyName: PolicyArn.split("/").at(-1) }));
    return Marker ? { AttachedPolicies: all.slice(5), IsTruncated: false } : { AttachedPolicies: all.slice(0, 5), IsTruncated: all.length > 5, Marker: "next" };
  });
  on(ListRolePoliciesCommand, ({ RoleName }) => ({ PolicyNames: Object.keys(role(RoleName)[1].inline), IsTruncated: false }));
  on(GetRolePolicyCommand, ({ RoleName, PolicyName }) => ({ RoleName, PolicyName, PolicyDocument: encoded(role(RoleName)[1].inline[PolicyName]) }));
  on(GetPolicyCommand, ({ PolicyArn }) => model.policies[PolicyArn]
    ? { Policy: { Arn: PolicyArn, PolicyName: PolicyArn.split("/").at(-1), Path: "/", PolicyId: "ANPA12345678901234567", IsAttachable: true, DefaultVersionId: "v3" } } : missing());
  on(GetPolicyVersionCommand, ({ PolicyArn, VersionId }) => ({ PolicyVersion: { Document: encoded(model.policies[PolicyArn]), VersionId, IsDefaultVersion: true } }));
}
export { IAMClient };
