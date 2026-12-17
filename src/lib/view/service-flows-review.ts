/**
 * Review changes (14) — the pure decisions behind the panel's footer.
 *
 * Ported from `components/deploy/changes-review.tsx` (blocking problems,
 * approval label, Production typed confirmation, content-keyed idempotency)
 * so the panel and its tests share one source. Reads only real payloads:
 * the server's `deploy.plan`, the working copy's validation issues, the
 * selected `Environment`, and the caller's workspace role (PLAN D5, D9).
 */
import type { ActionPlan } from "@/lib/actions/core";
import { roleShortfall, type WorkspaceRole } from "@/lib/domain/roles";
import type { ChangesetCost, Environment } from "@/lib/domain/types";
import type { ChangeGroup } from "./changes";

/** What the primary button does in this environment. */
export type DeployMode = "deploy" | "request-approval" | "rehearse";
/** The inline step Deploy opens before `deploy.apply` (open question 3). */
export type DeployConfirm = "none" | "confirm" | "typed";

export interface DeployGateInput {
  role: WorkspaceRole | null | undefined;
  /** the server's plan for `deploy.plan`; null while planning or when it failed */
  plan: Pick<ActionPlan, "blocked" | "requiresApproval" | "warnings"> | null;
  planning: boolean;
  /** the plan request failed (network, server) — plan-first means no deploy */
  planError?: string;
  /** `GET /api/projects/:id` → workingIssues */
  workingIssues: readonly { level: string; message: string; fix?: string }[];
  /** groups or items pending against this environment */
  changeCount: number;
  env: Pick<Environment, "name" | "class" | "managementMode" | "policies" | "deployedRevisionId"> | undefined;
  /** Sandbox / LocalStack: nothing real is deployed */
  simulated: boolean;
  /** the environment's connection provider id, when known */
  connectionProvider?: string;
}

export interface DeployGate {
  mode: DeployMode;
  /** the primary button's label */
  label: string;
  /** reasons the server (or, before it answers, the local validator) would refuse */
  blocking: string[];
  /** true when `blocking` came from the server's plan */
  blockedByPlan: boolean;
  warnings: string[];
  requiresApproval: boolean;
  /** set when the button must be disabled; says why (product law) */
  disabledReason?: string;
  confirm: DeployConfirm;
  /** the word to type when `confirm === "typed"` */
  confirmWord: string;
}

/** Blocking problems: the server's plan is the one authority once it lands. */
export function blockingReasons(
  plan: Pick<ActionPlan, "blocked"> | null,
  workingIssues: DeployGateInput["workingIssues"]
): string[] {
  if (plan) return plan.blocked ? [plan.blocked] : [];
  return workingIssues.filter((i) => i.level === "error").map((i) => `${i.message}${i.fix ? ` ${i.fix}` : ""}`);
}

export function deployGate(input: DeployGateInput): DeployGate {
  const { plan, env } = input;
  const blocking = blockingReasons(plan, input.workingIssues);
  const requiresApproval = plan?.requiresApproval ?? env?.policies.approvalRequired ?? false;
  const mode: DeployMode =
    env?.managementMode === "manual" && input.simulated ? "rehearse" : requiresApproval ? "request-approval" : "deploy";
  const label =
    mode === "rehearse"
      ? `Rehearse in ${input.connectionProvider === "localstack" ? "LocalStack" : "sandbox"}`
      : mode === "request-approval"
        ? "Request approval"
        : "Deploy";
  const confirm: DeployConfirm = env?.class === "production" ? "typed" : requiresApproval ? "confirm" : "none";

  let disabledReason: string | undefined;
  if (!env) disabledReason = "Pick an environment first.";
  else if (roleShortfall("editor", input.role ?? null, "Deploying"))
    disabledReason = roleShortfall("editor", input.role ?? null, "Deploying");
  else if (input.changeCount === 0 && env.deployedRevisionId)
    disabledReason = `Nothing to deploy: ${env.name} already runs this draft.`;
  else if (input.changeCount === 0) disabledReason = "Nothing to deploy yet. Add a service first.";
  else if (blocking.length > 0)
    disabledReason = plan?.blocked ?? "Fix the problems listed above first. Each one says what to do.";
  else if (input.planError) disabledReason = `The deploy could not be planned: ${input.planError}`;
  else if (!plan || input.planning) disabledReason = "Planning this deploy…";

  return {
    mode,
    label,
    blocking,
    blockedByPlan: !!plan?.blocked,
    warnings: plan?.warnings ?? [],
    requiresApproval,
    disabledReason,
    confirm,
    confirmWord: env?.name ?? "",
  };
}

/** The typed confirmation matches exactly (surrounding spaces forgiven), like a production delete. */
export const typedConfirmMatches = (typed: string, word: string): boolean => word !== "" && typed.trim() === word;

/** Why Discard is unavailable, or undefined when it can run. */
export function discardDisabledReason(role: WorkspaceRole | null | undefined, changeCount: number): string | undefined {
  const short = roleShortfall("editor", role ?? null, "Discarding the draft");
  if (short) return short;
  if (changeCount === 0) return "There is nothing to discard.";
  return undefined;
}

/** djb2 — enough to key a changeset, not a security hash (same as changes-review). */
export function contentKey(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/**
 * Keyed on what is being deployed, not on when the button was hit: two clicks
 * on the same changeset are the same deployment. `attempt` only moves after a
 * visible failure, so a retry is a real retry.
 */
export function deployIdempotencyKey(environmentId: string, changesetJson: string, message: string, attempt: number): string {
  return `deploy-${environmentId}-${contentKey(`${changesetJson}|${message.trim()}`)}-${attempt}`;
}

export interface HostingView {
  /** provider id ("sandbox", "aws", …) — render with `costProviderName` */
  provider: string | undefined;
  region: string | undefined;
  /** where the provider/region came from */
  source: "target" | "connection" | "cost" | "none";
}

/**
 * Where this environment runs: its chosen target, else its connection's
 * provider and the environment region, else the provider the estimate was
 * priced for. The estimate's own provenance line says how it was priced.
 */
export function hostingOf(
  env: Pick<Environment, "target" | "region"> | undefined,
  connectionProvider: string | undefined,
  cost: Pick<ChangesetCost, "provider" | "region"> | undefined
): HostingView {
  if (env?.target) return { provider: env.target.provider, region: env.target.region, source: "target" };
  if (connectionProvider) return { provider: connectionProvider, region: env?.region, source: "connection" };
  if (cost) return { provider: cost.provider, region: cost.region, source: "cost" };
  return { provider: undefined, region: env?.region, source: "none" };
}

/** "Draft · compared with production" — the draft is project-wide; the env is the diff target (open question 11). */
export function draftScopeLine(envName: string | undefined): string {
  return envName ? `Project draft · compared with ${envName}` : "Project draft";
}

/** The shield note under the estimate, honest about first deploys and simulated checks. */
export function liveNote(env: Pick<Environment, "deployedRevisionId"> | undefined, simulated: boolean): string {
  if (!env?.deployedRevisionId) return "Nothing runs here yet. This will be the first deployment.";
  return simulated
    ? "The current version stays live until health checks pass. On Sandbox the checks are simulated."
    : "The current version stays live until health checks pass.";
}

/** Rows that will be lost by Discard, as the confirm lists them. */
export function discardLossLines(groups: readonly Pick<ChangeGroup, "title" | "subtitle">[], max = 8): { lines: string[]; more: number } {
  const lines = groups.slice(0, max).map((g) => (g.subtitle ? `${g.title} (${g.subtitle})` : g.title));
  return { lines, more: Math.max(0, groups.length - max) };
}

/** First rows shown in the draft list before "Show N more". */
export const DRAFT_PREVIEW_ROWS = 5;
