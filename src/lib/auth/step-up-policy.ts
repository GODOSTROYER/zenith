/**
 * D2: which privileged action executions need an authenticator step-up (AAL2).
 *
 * The old rule was "every mutating deploy/operations action", which made a
 * sandbox simulation ask for TOTP at the last click (prod.md J6) while adding
 * nothing: a simulator holds no customer data and spends no money. The rule is
 * now two-sided:
 *
 * - Trust and security changes ALWAYS step up: anything admin-only (members,
 *   invites, policy, environment settings, deletion), connection and secret
 *   actions (cloud credentials are trust), and deploy.approve (a human
 *   approval is exactly what step-up protects).
 * - Environment-targeted deploy/operations actions step up only when the
 *   TARGET environment is production-tier or approval-required. Never for a
 *   sandbox or LocalStack target, and never in the explicit auth-off demo.
 *
 * The target is resolved server-side from the stored environment and its
 * stored connection, with the SAME resolver the action handler uses
 * (`requireEnvironment` / `requireDeployment`), so the guard and the handler
 * cannot disagree about which environment a body names. The body only names
 * an id; whether that id is production is never the client's claim. Anything
 * that cannot be resolved, or resolves to an unknown class or provider, fails
 * safe to "required".
 */
import type { ActionDef } from "@/lib/actions/core";
import type { Environment } from "@/lib/domain/types";
import { isDemoMode, isSupabaseConfigured } from "@/lib/supabase/env";
import { privilegedAction, trustOrSecurityAction } from "./mfa-routes";

export { privilegedAction, trustOrSecurityAction };

export type StepUpReason =
  | "not_privileged"
  | "trust_or_security"
  | "privileged_non_deploy"
  | "unresolved_target"
  | "demo_mode"
  | "simulated_provider"
  | "approval_required_environment"
  | "production_environment"
  | "unknown_provider"
  | "non_production_environment";

export interface StepUpDecision {
  requirement: "required" | "not_required";
  reason: StepUpReason;
  /** The stored environment the decision was made about, when one was resolved. */
  environmentId?: string;
}

type Def = Pick<ActionDef, "id" | "requiredRole" | "risk" | "mutates" | "category">;

/** Providers that simulate: no real infrastructure, credentials or spend behind them. */
const SIMULATED_PROVIDERS = new Set(["sandbox", "localstack"]);
/** Environment classes that are, by their stored class, not production-tier. */
const NON_PRODUCTION_CLASSES = new Set(["sandbox", "staging"]);

const required = (reason: StepUpReason, environmentId?: string): StepUpDecision => ({ requirement: "required", reason, ...(environmentId ? { environmentId } : {}) });
const notRequired = (reason: StepUpReason, environmentId?: string): StepUpDecision => ({ requirement: "not_required", reason, ...(environmentId ? { environmentId } : {}) });

/**
 * The explicit auth-off demo (no Supabase keys AND ZENITH_DEMO_MODE=1). Keys
 * are checked first so a configured install never even consults the flag:
 * `authMode()` ignores it there too.
 */
function demoMode(): boolean {
  return !isSupabaseConfigured() && isDemoMode();
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
/** Present-but-not-a-string is malformed: the handler would 400, the guard refuses to guess. */
const optionalString = (value: unknown): string | undefined | null =>
  value === undefined ? undefined : typeof value === "string" ? value : null;

/**
 * Which actions name an environment, and how. Only these may be relaxed: an
 * action that is not listed here (findings, alert rules, resource removal)
 * has no environment target this guard can prove, so it stays "required".
 */
const TARGETS: Record<string, "environment" | "deployment"> = {
  "deploy.apply": "environment",
  "deploy.rollback": "environment",
  "deploy.promote": "environment", // the target is `environmentId`; the source is only read
  "ops.restartService": "environment",
  "deploy.cancel": "deployment",
};

/**
 * Resolve the stored target environment exactly as the handler will, scoped
 * to the caller's workspace. Undefined means "could not prove a target".
 */
async function targetEnvironment(def: Def, body: unknown, workspaceId: string): Promise<Environment | undefined> {
  const kind = TARGETS[def.id];
  if (!kind) return undefined;
  const top = record(body);
  const input = top?.input === undefined ? {} : record(top.input);
  const scope = top?.scope === undefined ? {} : record(top.scope);
  if (!input || !scope) return undefined;
  const scopeProject = optionalString(scope.projectId);
  const scopeEnvironment = optionalString(scope.environmentId);
  if (scopeProject === null || scopeEnvironment === null) return undefined;
  // The same context `buildCtx` gives the handler; the actor is irrelevant to lookups.
  const ctx = { workspaceId, projectId: scopeProject, environmentId: scopeEnvironment, actor: { type: "user", id: "", name: "" } } as never;
  const { requireEnvironment, requireDeployment } = await import("@/lib/actions/defs/_shared");
  try {
    if (kind === "deployment") {
      const deploymentId = optionalString(input.deploymentId);
      if (!deploymentId) return undefined;
      const { q } = await import("@/lib/db/store");
      return q.environment(requireDeployment(ctx, deploymentId).environmentId);
    }
    const environmentId = optionalString(input.environmentId);
    if (environmentId === null) return undefined;
    return requireEnvironment(ctx, environmentId);
  } catch {
    // Absent, foreign or ambiguous: the handler will refuse it too. Fail safe.
    return undefined;
  }
}

/** The D2 decision for one stored environment. Exported for the review screen and tests. */
export async function environmentStepUp(env: Environment, workspaceId: string): Promise<StepUpDecision> {
  const { q } = await import("@/lib/db/store");
  const conn = q.connection(env.connectionId);
  // Only a stored connection in THIS workspace can vouch for the provider. A
  // dangling id is not "probably sandbox" here, even though the executor
  // defaults to the engine for it: unknown fails safe.
  const provider = conn && conn.workspaceId === workspaceId ? conn.provider : undefined;
  if (provider && SIMULATED_PROVIDERS.has(provider)) return notRequired("simulated_provider", env.id);
  if (env.policies?.approvalRequired !== false) return required("approval_required_environment", env.id);
  if (!NON_PRODUCTION_CLASSES.has(env.class)) return required("production_environment", env.id);
  if (!provider) return required("unknown_provider", env.id);
  return notRequired("non_production_environment", env.id);
}

/**
 * Does executing `def` with this request body need AAL2?
 * `body` is the raw /api/actions body ({ input, mode, scope }); only ids are
 * read from it. `context.workspaceId` is the server-resolved workspace.
 */
export async function stepUpRequirement(def: Def, body: unknown, context: { workspaceId?: string }): Promise<StepUpDecision> {
  if (!privilegedAction(def)) return notRequired("not_privileged");
  if (trustOrSecurityAction(def)) return required("trust_or_security");
  if (!TARGETS[def.id]) return required(def.category === "deploy" || def.category === "operations" ? "unresolved_target" : "privileged_non_deploy");
  // Demo has one local admin and no identity provider to step up against:
  // requireStepUp would only ever answer 503. Deploys there are simulations.
  if (demoMode()) return notRequired("demo_mode");
  if (!context.workspaceId) return required("unresolved_target");
  const env = await targetEnvironment(def, body, context.workspaceId);
  if (!env) return required("unresolved_target");
  return environmentStepUp(env, context.workspaceId);
}
