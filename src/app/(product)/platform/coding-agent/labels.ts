/** Plain-language labels for run states and budgets (no raw backend values in the UI). */
export const RUN_STATUS_LABEL: Record<string, string> = {
  running: "Working",
  completed: "Finished",
  budget_exhausted: "Stopped at a budget",
  failed: "Stopped by an error",
  cancelled: "Cancelled",
};

export const BUDGET_LABEL: Record<string, string> = {
  inputTokens: "Input tokens",
  outputTokens: "Output tokens",
  toolCalls: "Tool calls",
  wallTimeMs: "Working time",
  spendMicroUsd: "Estimated spend",
};

export function formatBudget(key: string, value: number): string {
  if (key === "wallTimeMs") return `${Math.round(value / 1000)} s`;
  if (key === "spendMicroUsd") return `$${(value / 1_000_000).toFixed(4)}`;
  return value.toLocaleString("en-US");
}

const PROVIDER_ERROR_TEXT: Record<string, string> = {
  model_not_configured: "No model key is configured on the execution worker, so the run could not start. Set ANTHROPIC_API_KEY in the worker's environment (the web app does not need it), restart the worker, then resume.",
  scheduler_unavailable: "The workflow engine could not be reached.",
  source_commit_moved: "The repository no longer matches the pinned commit.",
  model_rate_limited: "The model provider kept rate-limiting the run after several retries. Resume it later.",
  model_overloaded: "The model provider stayed overloaded after several retries. Resume it later.",
  model_server_error: "The model provider kept failing after several retries. Resume it later.",
  model_connection: "The model provider could not be reached after several retries. Resume it later.",
  model_deadline: "The model provider asked to wait longer than the run's remaining working time. Resume it later or with more working time.",
};

export function stopReasonText(reason: unknown): string | undefined {
  if (!reason || typeof reason !== "object") return undefined;
  const r = reason as { kind?: string; dimension?: string; detail?: string };
  switch (r.kind) {
    case "budget": return `The ${(BUDGET_LABEL[r.dimension ?? ""] ?? "a").toLowerCase()} budget was reached. Nothing further ran.`;
    case "provider_error": return PROVIDER_ERROR_TEXT[r.detail ?? ""] ?? "The model or the step failed. It can be resumed from the last checkpoint.";
    case "model_refused": return "The model declined to continue.";
    case "model_truncated": return "A model reply was cut off, so it was not acted on.";
    case "cancelled": return "Cancelled by an operator.";
    case "unsafe_loop": return "Stopped after repeated refused tool calls.";
    default: return undefined;
  }
}

/** What the run routes answered when they refused (status, finite code and `details.reason`; never free text from elsewhere). */
export interface RunCallFailure {
  status: number;
  code?: string;
  reason?: string;
  /** true when the server's own message names MFA (the step-up gate answers with the generic `policy_unavailable` code) */
  mentionsMfa?: boolean;
}

/**
 * A distinct, plain message for each way a start/resume/cancel can be refused, so "MFA is required",
 * "MFA could not be checked", "no model key on the worker" and "service unavailable" never collapse into
 * one generic sentence. Returns undefined for anything else (the caller falls back to the shared text).
 */
export function runCallErrorText(f: RunCallFailure): string | undefined {
  if (f.reason === "model_not_configured") return PROVIDER_ERROR_TEXT.model_not_configured.replace(", then resume.", ", then start the run again.");
  if (f.code === "mfa_required") return "This needs a recent MFA check. Verify your authenticator at Account > MFA challenge, then start the run again.";
  if (f.status === 503 && f.code === "policy_unavailable" && f.mentionsMfa) return "Your MFA status could not be verified, so the request was refused rather than allowed. Check the identity provider and the workspace MFA settings, then retry.";
  if (f.status === 503 && f.code === "policy_unavailable") return "Your identity or workspace membership could not be verified right now, so the request was refused rather than allowed. Try again shortly.";
  if (f.status === 503 && f.code === "platform_store_unavailable") return "The coding agent service is unavailable (the platform store or the workflow engine could not be reached). If a run was recorded, it can be resumed.";
  if (f.code === "role_insufficient") return "Only a workspace admin can run coding agents.";
  if (f.code === "browser_session_required") return "Start runs from the signed-in Zenith web app.";
  return undefined;
}
