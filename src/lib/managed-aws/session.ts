/**
 * Operator sessions for the managed workload account.
 *
 * A session is opened per step, never per deployment. Before any STS call: the configuration must be ready, the binding
 * must match the reviewed target, the grant must be live and name this workspace and environment, and its capability must
 * allow the step. STS then receives the step's session policy and the environment key as a session tag. The credentials
 * must come back for the workload account, the issue is recorded, and the session dies with the callback.
 */
import { AssumeRoleCommand, STSClient } from "@aws-sdk/client-sts";
import type { CapabilityGrantClaims } from "@/lib/controlplane/types";
import { createDirectAwsSession, type SessionHandle, type TemporaryCredentials } from "@/lib/credentials/aws/session";
import { roleSessionName } from "@/lib/credentials/aws/tags";
import { TAG_ENVIRONMENT, TAG_OPERATION, TAG_WORKSPACE } from "@/lib/credentials/aws/naming";
import type { AwsSession, CredentialEventSink } from "@/lib/credentials/types";
import type { ManagedAwsConfigState } from "./config";
import { ManagedAwsError } from "./errors";
import { TAG_KEY, TAG_TARGET, type ManagedScope } from "./names";
import { managedSessionPolicyJson, STEP_CAPABILITIES, type ManagedStep } from "./policies";
import { matchManagedTarget, type ManagedAwsBinding, type ManagedAwsTarget } from "./target";

export const MANAGED_CONNECTION_PREFIX = "zenith-managed-aws:";
const SESSION_SEC = 900;
/** The builder's links are signed with the hand-off session and cannot outlive it, so it covers one whole build. */
export const HANDOFF_SESSION_SEC = 2700;
const TAG_VALUE = /^[A-Za-z0-9_.:/=+@-]{1,256}$/;

export interface ManagedSessionDeps {
  config: () => ManagedAwsConfigState;
  loadBinding: (scope: ManagedScope) => Promise<ManagedAwsBinding | null>;
  /** default: `new STSClient({ region })` with the worker's own identity */
  sts?: (region: string) => Pick<STSClient, "send" | "destroy">;
  /** Records the issue. A failure means the session is not handed out. */
  emit: CredentialEventSink;
  now?: () => Date;
  /** tests replace the client factory; production uses the brokered direct session */
  createSession?: (input: { accountId: string; region: string; expiresAt: Date; now: () => Date; credentials: TemporaryCredentials }) => SessionHandle;
}

export interface OpenManagedOperation {
  grant: CapabilityGrantClaims;
  scope: ManagedScope;
  /** the target stored with the review; never derived from the current binding */
  reviewed: unknown;
}

/** One operation on one environment. It exposes steps, never credentials. */
export interface ManagedOperation {
  readonly target: ManagedAwsTarget;
  readonly operationId: string;
  step<T>(step: ManagedStep, fn: (session: AwsSession) => Promise<T>, opts?: { buildId?: string }): Promise<T>;
}

export interface ManagedSessions {
  open(input: OpenManagedOperation): Promise<ManagedOperation>;
}

export function createManagedSessions(deps: ManagedSessionDeps): ManagedSessions {
  const now = deps.now ?? (() => new Date());

  /** Runs again before every step, so a revoked or changed binding stops the next step of a running operation. */
  async function check(input: OpenManagedOperation): Promise<ManagedAwsTarget> {
    const config = deps.config();
    if (config.state === "off") throw new ManagedAwsError("disabled", "Zenith Managed AWS is not available yet.");
    if (config.state !== "ready") throw new ManagedAwsError("not_configured", "Zenith Managed AWS is not fully configured.");
    const { grant, scope } = input;
    if (!grant || typeof grant.op !== "string" || !grant.op || !Number.isFinite(grant.exp) || grant.exp <= Math.floor(now().getTime() / 1000)) throw new ManagedAwsError("grant_refused", "The capability grant is missing or has expired.");
    if (grant.ws !== scope.workspaceId || grant.env !== scope.environmentId || (grant.proj !== undefined && grant.proj !== scope.projectId)) throw new ManagedAwsError("grant_refused", "The capability grant does not belong to this environment.");
    return matchManagedTarget({ config, scope, reviewed: input.reviewed, binding: await deps.loadBinding(scope), phase: grant.cap === "infrastructure.destroy" ? "teardown" : "deploy" });
  }

  async function assume(target: ManagedAwsTarget, grant: CapabilityGrantClaims, step: ManagedStep, buildId?: string): Promise<SessionHandle> {
    if (!STEP_CAPABILITIES[step]?.includes(grant.cap)) throw new ManagedAwsError("grant_refused", `This operation may not run the managed AWS step "${step}".`);
    const { config: t, scope, names } = target;
    const tags: Record<string, string> = { [TAG_KEY]: names.key, [TAG_WORKSPACE]: scope.workspaceId, [TAG_ENVIRONMENT]: scope.environmentId, [TAG_TARGET]: t.managedTargetId, [TAG_OPERATION]: grant.op };
    if (Object.values(tags).some(v => !TAG_VALUE.test(v))) throw new ManagedAwsError("invalid_input", "An identifier cannot be used as a session tag.");
    const policy = managedSessionPolicyJson(target, step, buildId);
    const durationSec = step === "build.handoff" ? HANDOFF_SESSION_SEC : SESSION_SEC;
    const sts = (deps.sts ?? ((region: string) => new STSClient({ region, maxAttempts: 3 })))(t.region);
    let out;
    try {
      out = await sts.send(new AssumeRoleCommand({
        RoleArn: t.operatorRoleArn, RoleSessionName: roleSessionName(grant.op), ExternalId: t.operatorExternalId,
        DurationSeconds: durationSec, Policy: policy, Tags: Object.entries(tags).map(([Key, Value]) => ({ Key, Value })),
      }));
    } catch {
      throw new ManagedAwsError("session_refused", "The managed AWS account refused the operator session.");
    } finally { sts.destroy(); }
    const c = out.Credentials;
    const account = /^arn:aws:sts::(\d{12}):assumed-role\//.exec(out.AssumedRoleUser?.Arn ?? "")?.[1];
    if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken || !c.Expiration || account !== t.workloadAccountId) {
      throw new ManagedAwsError("session_refused", "The operator session did not come from the managed AWS account.");
    }
    const credentials: TemporaryCredentials = { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.SessionToken, expiration: c.Expiration };
    const expiresAt = new Date(Math.min(c.Expiration.getTime(), Math.max(grant.exp * 1000, now().getTime() + 1000)));
    const handle = (deps.createSession ?? createDirectAwsSession)({ accountId: t.workloadAccountId, region: t.region, expiresAt, now, credentials });
    try {
      await deps.emit({
        type: "credential.assumed", workspaceId: scope.workspaceId, projectId: scope.projectId, environmentId: scope.environmentId, operationId: grant.op, correlationId: grant.op,
        data: { connectionId: `${MANAGED_CONNECTION_PREFIX}${scope.environmentId}`, purpose: step, mode: "aws_assume_role", durationSec, roleArn: t.operatorRoleArn, capability: grant.cap },
      });
    } catch {
      handle.revoke();
      throw new ManagedAwsError("session_refused", "The operator session could not be recorded, so it was not used.");
    }
    return handle;
  }

  return {
    async open(input) {
      const target = await check(input);
      return {
        target,
        operationId: input.grant.op,
        async step(step, fn, opts) {
          const handle = await assume(await check(input), input.grant, step, opts?.buildId);
          try { return await fn(handle.session); }
          finally { handle.revoke(); }
        },
      };
    },
  };
}
