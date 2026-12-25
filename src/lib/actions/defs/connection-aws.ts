/**
 * Keyless AWS connections: identifiers only, strict inputs, workspace-scoped
 * platform lookups. Creating trust is a customer bootstrap step; creation
 * performs no STS call and leaves both records unverified. Verification assumes
 * the observe role and the deploy role (when the connection has one), checks the
 * caller identity of each and requires both to refuse other connections; it does
 * not prove worker health.
 */
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { defineAction, type ActionContext, type ActionPlan } from "@/lib/actions/core";
import { requireConnection } from "./_shared";
import { db, save } from "@/lib/db/store";
import { id, type CloudConnection } from "@/lib/domain/types";
import type { AwsConnectionConfig } from "@/lib/credentials/types";
import { isAccountId, isExternalId, parseRoleArn } from "@/lib/credentials/aws/arn";
import { loadCredentialsConfig } from "@/lib/credentials/config";
import { workloadSubject } from "@/lib/credentials/oidc/issuer";
import { bridgeDeps } from "@/lib/bridge/deps";
import { deployBlocker, recordAwsVerification, verifyAwsRoles } from "@/lib/connections/aws-verify";
import { findSecret } from "@/lib/capabilities/secret-guard";
import { isAwsStateKmsArn, isBootstrapNameSuffix, isSupportedAwsConnectionRegion } from "@/lib/credentials/aws/naming";
import { AwsLimitError, assertAwsBootstrapLimits } from "@/lib/credentials/aws/limits";
import { verifyPublishedTemplate, TEMPLATE_UNAVAILABLE } from "@/lib/credentials/aws/template-check";
import { derivedRoleArns, generateBootstrapNameSuffix, launchParameters, quickCreateUrl, stackNameFor, type LaunchTrust } from "@/lib/credentials/aws/launch";

export const AWS_CONNECTION_PERMISSIONS = [
  "Observe role: read-only describe/list/get inventory; cannot read secret values. It reads Lambda, CodeBuild and EC2 instance settings only for resources Zenith created; ECS task definitions and EC2 launch templates stay readable account-wide because AWS cannot limit those reads.",
  "Deploy role: manage supported resources tagged zenith:managed=true or named zenith-*; IAM roles only with the workload permission boundary attached.",
  "Deploy role cannot modify its own roles, the observe roles, CodeBuild role or permission boundary; cannot create users/access keys or read secret values.",
  "State bucket: read/write state and build artifacts; cannot delete/reconfigure the bucket or delete object versions. DNS writes only in explicitly allowed hosted zones.",
  "Known IAM limits: ECS task-definition registration uses Resource:*; session policies only narrow bootstrap permissions. Workloads may read their own injected secrets under their boundary.",
];
const role = z.string().max(2048).refine((v) => !!parseRoleArn(v), "Use an IAM role ARN.");
const Input = z.object({
  label: z.string().trim().min(1).max(120).refine((v) => !findSecret(v), "Use a label without secret material.").optional(),
  region: z.string().refine(isSupportedAwsConnectionRegion, "Choose a supported AWS region."),
  accountId: z.string().refine(isAccountId, "Use a 12-digit AWS account id."),
  /** Omit with the role ARNs to let Zenith generate a unique suffix (one-click path); an explicit value is kept as is. */
  bootstrapNameSuffix: z.string().max(20).refine(isBootstrapNameSuffix, "Use an empty suffix or a dash followed by 1 to 19 lowercase letters, digits or dashes.").optional(),
  /** Omit both to have Zenith derive them from the account id and suffix; the template's role names are fixed. */
  observeRoleArn: role.optional(), deployRoleArn: role.optional(),
  /** Omitted: AssumeRole + ExternalId when the installation configures ZENITH_AWS_BROKER_PRINCIPAL_ARN, otherwise OIDC. */
  mode: z.enum(["oidc_web_identity", "aws_assume_role"]).optional(),
  stateBucket: z.string().min(3).max(63).regex(/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/, "Use an S3 bucket name.").refine((v) => !v.includes("..") && !/^\d+\.\d+\.\d+\.\d+$/.test(v) && !v.startsWith("xn--") && !v.endsWith("-s3alias") && !v.endsWith("--ol-s3") && !v.endsWith(".mrap") && !v.endsWith("--x-s3") && !v.endsWith("--table-s3"), "Use a valid S3 bucket name.").optional(),
  stateKmsKeyArn: z.string().regex(/^arn:(aws|aws-cn|aws-us-gov):kms:[a-z0-9-]+:\d{12}:key\/[A-Za-z0-9-]+$/, "Use a KMS key ARN.").optional(),
  permissionsBoundaryArn: z.string().max(2048).regex(/^arn:(aws|aws-cn|aws-us-gov):iam::\d{12}:policy\/[A-Za-z0-9+=,.@_/-]+$/, "Use an IAM policy ARN.").optional(),
  codeBuildRoleArn: role.optional(),
  /** The bootstrap's SecretWriterRoleArn output: service secrets reach AWS Secrets Manager only through this distinct role. */
  secretWriterRoleArn: role.optional(),
  sessionDurationSec: z.number().int().min(900).max(3600).optional(),
}).strict().superRefine((input, ctx) => {
  const derived = input.observeRoleArn === undefined && input.deployRoleArn === undefined;
  if (!derived && (input.observeRoleArn === undefined || input.deployRoleArn === undefined)) ctx.addIssue({ code: "custom", path: [input.observeRoleArn === undefined ? "observeRoleArn" : "deployRoleArn"], message: "Enter both role ARNs, or neither to let Zenith derive them." });
  if (derived && input.secretWriterRoleArn !== undefined) ctx.addIssue({ code: "custom", path: ["secretWriterRoleArn"], message: "Zenith derives the secret writer role together with the other roles; enter all role ARNs or none." });
  if (input.secretWriterRoleArn && [input.observeRoleArn, input.deployRoleArn].includes(input.secretWriterRoleArn)) ctx.addIssue({ code: "custom", path: ["secretWriterRoleArn"], message: "Use the bootstrap's distinct secret writer role, not the observe or deploy role." });
  for (const key of ["observeRoleArn", "deployRoleArn", "codeBuildRoleArn", "secretWriterRoleArn"] as const) {
    if (input[key] && parseRoleArn(input[key])?.accountId !== input.accountId) ctx.addIssue({ code: "custom", path: [key], message: "Role account must match accountId." });
    if (input[key] && parseRoleArn(input[key])?.partition !== "aws") ctx.addIssue({ code: "custom", path: [key], message: "Choose a role in the supported commercial AWS partition." });
  }
  for (const key of ["permissionsBoundaryArn", "stateKmsKeyArn"] as const) {
    if (input[key] && input[key].split(":")[4] !== input.accountId) ctx.addIssue({ code: "custom", path: [key], message: "ARN account must match accountId." });
  }
  // Every IAM and S3 name derived from the suffix must fit; refuse at registration, not at the first deploy.
  // A generated suffix has a fixed length, so check that length when the caller leaves it to Zenith.
  try { assertAwsBootstrapLimits({ bootstrapNameSuffix: input.bootstrapNameSuffix ?? (derived ? "-z00000000" : ""), accountId: input.accountId, region: input.region }); }
  catch (error) { if (error instanceof AwsLimitError) ctx.addIssue({ code: "custom", path: ["bootstrapNameSuffix"], message: error.message }); else throw error; }
  if (input.stateKmsKeyArn !== undefined && !isAwsStateKmsArn(input.stateKmsKeyArn, input.accountId, input.region)) ctx.addIssue({ code: "custom", path: ["stateKmsKeyArn"], message: "State encryption key must match the account, commercial partition and connection region." });
});
type Input = z.input<typeof Input>;
const TEMPLATE = "deploy/aws/zenith-connection.cfn.yaml";

function bootstrapValues(ctx: ActionContext, connectionId: string) {
  const issuer = loadCredentialsConfig().oidcIssuer;
  return { subject: workloadSubject(ctx.workspaceId, connectionId), issuerHost: issuer?.replace(/^https?:\/\//, ""), template: TEMPLATE, tofuModule: "deploy/aws/tofu-module" };
}

const isDerived = (input: Input) => input.observeRoleArn === undefined && input.deployRoleArn === undefined;

/** The installation chooses the default trust model; an explicit mode is respected. Invalid config falls back to OIDC and is reported by the plan. */
function resolveMode(input: Input): "oidc_web_identity" | "aws_assume_role" {
  if (input.mode) return input.mode;
  try { return loadCredentialsConfig().awsBrokerPrincipalArn ? "aws_assume_role" : "oidc_web_identity"; }
  catch { return "oidc_web_identity"; }
}

/**
 * An AWS account holds one OIDC provider per issuer, and deleting the stack that created it breaks every other
 * connection that relies on it. Default CreateOidcProvider to "no" when this workspace already has a verified
 * OIDC connection for the account. Only this workspace's own connections are consulted, so the answer never
 * depends on (or reveals) what other workspaces do.
 */
async function workspaceHasOidcProvider(workspaceId: string, accountId: string): Promise<boolean> {
  try {
    const { repos } = await import("@/lib/controlplane/db");
    const sql = await bridgeDeps().connectionSql();
    const rows = await repos.connections.list(sql, workspaceId, { provider: "aws" });
    return rows.some((row) => row.status === "verified" && row.config.provider === "aws" && row.config.mode === "oidc_web_identity" && row.config.accountId === accountId);
  } catch { return false; }
}

/** The one-click link, when this installation has published a template whose content matches its digest and the chosen trust model is fully configured. */
async function launchFor(input: { region: string; suffix: string; trust: LaunchTrust }) {
  const parameters = launchParameters(input.trust, input.suffix);
  const stackName = stackNameFor(input.suffix);
  let templateUrl: string | undefined;
  try { templateUrl = loadCredentialsConfig().awsConnectionTemplateUrl; } catch { templateUrl = undefined; }
  const trustReady = input.trust.mode === "oidc_web_identity" ? Boolean(input.trust.issuerHost) : Boolean(input.trust.principalArn);
  const checked = templateUrl && trustReady ? await verifyPublishedTemplate(templateUrl) : undefined;
  const url = templateUrl && checked?.ok ? quickCreateUrl({ region: input.region, templateUrl, stackName, parameters }) : undefined;
  const notice = checked && !checked.ok ? TEMPLATE_UNAVAILABLE : undefined;
  return { stackName, parameters, ...(url && templateUrl ? { templateUrl, url } : {}), ...(notice ? { notice } : {}) };
}

function creationPlan(ctx: ActionContext, input: Input): ActionPlan {
  const mode = resolveMode(input);
  let values: ReturnType<typeof bootstrapValues> | undefined;
  let blocked: string | undefined;
  try {
    values = bootstrapValues(ctx, "preview");
    values.subject = values.subject.replace(/conn:preview$/, "conn:<connection-id>");
    if (mode === "oidc_web_identity" && loadCredentialsConfig().oidcIssuer?.startsWith("http:")) blocked = "AWS must reach the issuer over public HTTPS. Set ZENITH_OIDC_ISSUER to a public HTTPS URL.";
  }
  catch { blocked = "Credential configuration is invalid. Correct ZENITH_OIDC_ISSUER and signing-key settings, then retry."; }
  if (mode === "oidc_web_identity" && !values?.issuerHost) blocked ??= "Set ZENITH_OIDC_ISSUER to the public HTTPS issuer URL, then create this connection.";
  return {
    summary: `Create a keyless AWS connection for account ${input.accountId} in ${input.region}.`,
    details: [
      ...AWS_CONNECTION_PERMISSIONS,
      `Run ${TEMPLATE} or deploy/aws/tofu-module in your AWS account; Zenith does not create this bootstrap stack.`,
      isDerived(input) && input.bootstrapNameSuffix === undefined
        ? "Bootstrap NameSuffix: generated for this connection, so this workspace can add another connection to the same account. Zenith derives the role ARNs from the account id and this suffix."
        : `Bootstrap NameSuffix: ${input.bootstrapNameSuffix || "empty"}. Use the same value in the bootstrap stack and this connection.`,
      ...(mode === "oidc_web_identity" ? [
        `OIDC subject: ${values?.subject ?? `zenith:ws:${ctx.workspaceId}:conn:<connection-id>`}. The exact connection id and subject are shown right after creation.`,
        `Issuer host (no scheme): ${values?.issuerHost ?? "unset (ZENITH_OIDC_ISSUER)"}. AWS must reach it over public HTTPS.`,
      ] : [
        "Zenith generates a random ExternalId (not a secret) at creation and returns it for the template, together with ZenithPrincipalArn, the Zenith role allowed to assume your roles. Never supply an access key.",
      ]),
      "No live verification runs at creation. The records stay connecting / pending_verification until connection.verifyAws passes: both roles must work for this connection and refuse every other.",
    ], costDeltaUsd: 0, risk: "medium", warnings: [], requiresApproval: false, blocked,
  };
}

defineAction<Input>({
  id: "connection.createAws", title: "Connect AWS keylessly", category: "connection", risk: "medium", requiredRole: "admin", mutates: true, input: Input,
  plan: creationPlan,
  async execute(ctx, input) {
    const plan = creationPlan(ctx, input);
    if (plan.blocked) return { ok: false, summary: "AWS connection cannot be created yet.", error: plan.blocked };
    const connectionId = id();
    const mode = resolveMode(input);
    const externalId = mode === "aws_assume_role" ? `zenith-${randomBytes(16).toString("hex")}` : undefined;
    if (externalId && !isExternalId(externalId)) throw new Error("ExternalId generation failed.");
    const derived = isDerived(input);
    const suffix = input.bootstrapNameSuffix ?? (derived ? generateBootstrapNameSuffix() : "");
    try { assertAwsBootstrapLimits({ bootstrapNameSuffix: suffix, accountId: input.accountId, region: input.region }); }
    catch { return { ok: false, summary: "AWS connection was not created.", error: "The generated resource names do not fit AWS limits for this account and region." }; }
    const roleArns = derived ? derivedRoleArns(input.accountId, suffix) : { observeRoleArn: input.observeRoleArn!, deployRoleArn: input.deployRoleArn!, ...(input.secretWriterRoleArn ? { secretWriterRoleArn: input.secretWriterRoleArn } : {}) };
    const { label, ...identifiers } = input;
    const config: AwsConnectionConfig = { ...identifiers, ...roleArns, bootstrapNameSuffix: suffix, mode, provider: "aws", ...(externalId ? { externalId } : {}) };
    try {
      const { repos } = await import("@/lib/controlplane/db");
      const sql = await bridgeDeps().connectionSql();
      await repos.connections.create(sql, { id: connectionId, legacyConnectionId: connectionId, workspaceId: ctx.workspaceId, createdBy: ctx.actor.id, config });
    } catch {
      return { ok: false, summary: "AWS connection was not created.", error: "The platform connection store refused the write. Check its configuration and schema, then retry." };
    }
    const conn: CloudConnection = { id: connectionId, workspaceId: ctx.workspaceId, provider: "aws", label: label || `AWS ${input.accountId} ${input.region}`, region: input.region, status: "connecting", grantedPermissions: [...AWS_CONNECTION_PERMISSIONS], platformConnectionId: connectionId, createdAt: new Date().toISOString() };
    db().connections.push(conn);
    save();
    const values = bootstrapValues(ctx, connectionId);
    let principalArn: string | undefined;
    try { principalArn = loadCredentialsConfig().awsBrokerPrincipalArn; } catch { principalArn = undefined; }
    const trust: LaunchTrust = mode === "oidc_web_identity"
      ? { mode, issuerHost: values.issuerHost ?? "", subject: values.subject }
      : { mode, externalId: externalId!, ...(principalArn ? { principalArn } : {}) };
    const reuseProvider = trust.mode === "oidc_web_identity" && await workspaceHasOidcProvider(ctx.workspaceId, input.accountId);
    const launch = await launchFor({ region: input.region, suffix, trust: reuseProvider && trust.mode === "oidc_web_identity" ? { ...trust, createOidcProvider: false } : trust });
    return { ok: true, summary: "AWS connection saved; bootstrap trust and run connection.verifyAws before deploying.", data: {
      connectionId, platformConnectionId: connectionId, status: conn.status, ...values, mode, region: input.region, accountId: input.accountId,
      bootstrapNameSuffix: suffix, roleArns, launch,
      ...(externalId ? { externalId, requiredTemplateParameter: "ZenithPrincipalArn", ...(principalArn ? { zenithPrincipalArn: principalArn } : {}) } : {}),
    } };
  },
});

const Ref = z.object({ connectionId: z.string().min(1) }).strict();
defineAction<z.infer<typeof Ref>>({
  id: "connection.verifyAws", title: "Verify AWS connection", category: "connection", risk: "low", requiredRole: "editor", mutates: true, input: Ref,
  plan(ctx, input) {
    const conn = requireConnection(ctx, input.connectionId);
    return { summary: `Verify ${conn.label}.`, details: ["Assumes the observe and deploy roles with short-lived credentials and checks that each is in the configured account.", "Sends requests that carry a different identity and requires the roles to refuse them. If one is accepted, the connection is not healthy and cannot deploy until its trust policy is fixed.", "Reads the deploy role's policies and compares them with what a deploy needs.", "Changes nothing in your account."], costDeltaUsd: 0, risk: "low", warnings: [], requiresApproval: false, blocked: conn.provider !== "aws" || !conn.platformConnectionId ? "Use connection.createAws to create a platform-linked AWS connection first." : undefined };
  },
  async execute(ctx, input) {
    const conn = requireConnection(ctx, input.connectionId);
    if (conn.provider !== "aws" || !conn.platformConnectionId) return { ok: false, summary: "Verification refused.", error: "Use connection.createAws to create a platform-linked AWS connection first." };
    try {
      const { repos } = await import("@/lib/controlplane/db");
      const deps = bridgeDeps();
      const sql = await deps.connectionSql();
      const resolve = (id: string) => repos.connections.get(sql, ctx.workspaceId, id);
      const platform = await resolve(conn.platformConnectionId);
      if (!platform || platform.status === "revoked" || platform.config.provider !== "aws") return { ok: false, summary: "Verification refused.", error: "A usable platform AWS connection was not found. Create a new connection." };
      const broker = await deps.credentialBroker(resolve);
      const target = { workspaceId: ctx.workspaceId, id: conn.platformConnectionId, config: platform.config };
      const checked = await verifyAwsRoles(broker, target);
      const recorded = await sql.tx(async (tx) => {
        const row = await repos.connections.recordVerification(tx, { workspaceId: ctx.workspaceId, id: target.id, ok: checked.ok, detail: checked.detail });
        if (row) await recordAwsVerification(tx, target, checked);
        return row;
      });
      if (!recorded) return { ok: false, summary: "Verification was not saved.", error: "The platform connection was revoked during verification; create a new connection." };
      // The roles can pass while the account belongs to another workspace; the stored status decides.
      const result = checked.ok && recorded.status !== "verified" ? { ...checked, ok: false, detail: recorded.verificationDetail ?? checked.detail } : checked;
      // Usable and exclusive, but not able to deploy: readable, not healthy.
      const blocked = deployBlocker(result);
      conn.status = !result.ok ? "disconnected" : blocked ? "degraded" : "healthy";
      conn.lastCheckedAt = new Date().toISOString();
      save();
      const summary = !result.ok ? "AWS verification failed."
        : blocked ? "Connected, but this connection cannot deploy yet."
        : result.roles.includes("deploy") ? "Verified: both roles work for this connection, refuse others, and the deploy role has the permissions a deploy needs."
        : "Observe role verified: it works for this connection and refuses others. This connection has no deploy role.";
      return { ok: result.ok && !blocked, summary, error: result.ok ? blocked : result.detail, data: { connectionId: conn.id, status: conn.status, platformStatus: recorded.status, detail: blocked ?? result.detail, canDeploy: result.ok && !blocked && result.roles.includes("deploy") } };
    } catch {
      return { ok: false, summary: "AWS verification could not be completed.", error: "Restore the platform store and credential broker, then run connection.verifyAws again." };
    }
  },
});
