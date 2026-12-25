/**
 * Source page error classifier: one failed request -> one specific, actionable message.
 *
 * Error-code contract (consumed, not produced, here). Routes answer
 * `{ error: { code?: string, message: string, fix?: string } }` with an HTTP status; the client
 * `ApiError` carries `status` and `code`. The classifier reads `code` FIRST, then falls back to the
 * HTTP status, so it keeps working while the GitHub routes gain codes:
 *
 *   kind          codes accepted                                        status fallback
 *   not_found     repo_not_found, repository_not_found, not_found       404
 *   mfa_required  mfa_required                                          403 whose message mentions MFA
 *   rate_limited  rate_limited, github_rate_limited                     429
 *   private_repo  repo_private, private_repository                      -
 *   too_large     repo_too_large, too_large                             413
 *   empty         repo_empty                                            -
 *   refused       refused, policy_denied                                403
 *   unavailable   github_unavailable, policy_unavailable, unavailable   502, 503, 504, network failure
 *   invalid       invalid_request, invalid                              400
 *   sign_in       browser_session_required, unauthenticated             401
 *   unknown       anything else                                         anything else
 *
 * `policy_unavailable` whose message mentions MFA is reported as `mfa_required` (the policy could not
 * verify MFA). Server message text is only pattern-matched, never shown: it can carry upstream detail.
 * Pure: no React, no fetch.
 */

export type SourceErrorKind =
  | "not_found" | "mfa_required" | "rate_limited" | "private_repo" | "refused"
  | "too_large" | "empty" | "unavailable" | "invalid" | "sign_in" | "unknown";

export interface SourceErrorView { kind: SourceErrorKind; title: string; message: string }

export type SourceErrorContext = "inspect" | "bind" | "apply";

const CODES: Record<string, SourceErrorKind> = {
  repo_not_found: "not_found", repository_not_found: "not_found", not_found: "not_found",
  mfa_required: "mfa_required",
  rate_limited: "rate_limited", github_rate_limited: "rate_limited",
  repo_private: "private_repo", private_repository: "private_repo",
  repo_too_large: "too_large", too_large: "too_large",
  repo_empty: "empty",
  refused: "refused", policy_denied: "refused",
  github_unavailable: "unavailable", policy_unavailable: "unavailable", unavailable: "unavailable",
  invalid_request: "invalid", invalid: "invalid",
  browser_session_required: "sign_in", unauthenticated: "sign_in",
};

const MFA = /\bMFA\b|multi-factor|two-factor|2FA/i;

function facts(error: unknown): { status?: number; code?: string; message: string; network: boolean } {
  if (!error || typeof error !== "object") return { message: "", network: false };
  const e = error as { status?: unknown; code?: unknown; message?: unknown; name?: unknown };
  const status = typeof e.status === "number" ? e.status : undefined;
  const code = typeof e.code === "string" ? e.code : undefined;
  const message = typeof e.message === "string" ? e.message : "";
  // fetch() rejects with a TypeError when the server cannot be reached at all.
  const network = status === undefined && e.name === "TypeError";
  return { status, code, message, network };
}

export function sourceErrorKind(error: unknown): SourceErrorKind {
  const { status, code, message, network } = facts(error);
  const byCode = code ? CODES[code] : undefined;
  if (byCode === "unavailable" && code === "policy_unavailable" && MFA.test(message)) return "mfa_required";
  if (byCode) return byCode;
  if (network) return "unavailable";
  switch (status) {
    case 400: return "invalid";
    case 401: return "sign_in";
    case 403: return MFA.test(message) ? "mfa_required" : "refused";
    case 404: return "not_found";
    case 413: return "too_large";
    case 429: return "rate_limited";
    case 502: case 503: case 504: return "unavailable";
    default: return "unknown";
  }
}

const VIEWS: Record<SourceErrorContext, Record<SourceErrorKind, Omit<SourceErrorView, "kind">>> = {
  inspect: {
    not_found: { title: "Repository not found", message: "GitHub has no repository with that owner/name, or it is private. Check the spelling; to inspect a private repository, bind it first with Install and bind repository." },
    mfa_required: { title: "Multi-factor authentication required", message: "Your workspace policy requires verified MFA for this. Sign in again with MFA, then retry." },
    rate_limited: { title: "GitHub rate limit reached", message: "Too many GitHub requests were made recently. Wait a few minutes and retry, or bind the repository so Zenith uses the GitHub App's own limit." },
    private_repo: { title: "Repository is private", message: "Public inspection cannot read a private repository. Bind it with Install and bind repository, then inspect it." },
    too_large: { title: "Repository too large to inspect", message: "This repository (or the chosen commit) is over Zenith's inspection size limit. Inspect one app directory with the application root, or a smaller ref." },
    empty: { title: "Repository is empty", message: "GitHub reports no commits here. Push a commit that includes a Dockerfile, then check again." },
    refused: { title: "Access refused", message: "This repository cannot be read from this workspace. Check that it is the bound repository and that the GitHub App still has access, or ask a workspace admin." },
    unavailable: { title: "GitHub or Zenith is unreachable", message: "The source could not be read because GitHub or a Zenith service did not respond. Nothing was changed. Retry in a minute." },
    invalid: { title: "Check the repository details", message: "Enter the repository as owner/name, a branch, tag or commit as the ref, and a relative subdirectory without .. or a leading slash." },
    sign_in: { title: "Sign in required", message: "Your session has ended. Sign in again, then retry the inspection." },
    unknown: { title: "Inspection failed", message: "The repository could not be inspected. Retry; if it keeps failing, check the repository on GitHub." },
  },
  bind: {
    not_found: { title: "Repository not found", message: "GitHub has no repository with that owner/name that you can see. Check the spelling, then try again." },
    mfa_required: { title: "Multi-factor authentication required", message: "Your workspace policy requires verified MFA to change the GitHub source. Sign in again with MFA, then retry." },
    rate_limited: { title: "GitHub rate limit reached", message: "Too many GitHub requests were made recently. Wait a few minutes, then retry." },
    private_repo: { title: "Repository is private", message: "Install the Zenith GitHub App on the account that owns it, then bind it again." },
    too_large: { title: "Repository too large", message: "This repository is over Zenith's size limit for source access. Connect a smaller repository, or ask an operator about the limit." },
    empty: { title: "Repository is empty", message: "Push a first commit to the repository, then connect it again." },
    refused: { title: "Access refused", message: "Changing the GitHub source needs the admin role, a current browser session and GitHub access to the repository. Reload, then retry or ask a workspace admin." },
    unavailable: { title: "GitHub or Zenith is unreachable", message: "The binding could not be changed because GitHub or a Zenith service did not respond. Reload to check the current state, then retry." },
    invalid: { title: "Check the repository", message: "Enter the repository as owner/name, for example acme/shop." },
    sign_in: { title: "Sign in required", message: "Your session has ended. Sign in again, then retry." },
    unknown: { title: "The binding did not change", message: "Reload to check the current state, then retry." },
  },
  apply: {
    not_found: { title: "Project not found", message: "The project you chose is no longer in this workspace. Reload the page and choose a project again." },
    mfa_required: { title: "Multi-factor authentication required", message: "Your workspace policy requires verified MFA to change projects. Sign in again with MFA, then retry." },
    rate_limited: { title: "Too many requests", message: "Zenith is limiting requests right now. Wait a minute, then apply the plan again." },
    private_repo: { title: "Repository is private", message: "Bind the repository first, inspect it again, then apply the new plan." },
    too_large: { title: "Plan too large", message: "The proposed plan was refused as too large. Inspect a single app directory, then apply its plan." },
    empty: { title: "Repository is empty", message: "Push a first commit to the repository, then inspect it again." },
    refused: { title: "Not allowed", message: "Applying a plan needs the editor role in this workspace. Ask a workspace admin for access." },
    unavailable: { title: "Zenith is unreachable", message: "The plan could not be applied because a Zenith service did not respond. Open the project to check whether it changed before retrying." },
    invalid: { title: "Plan no longer valid", message: "The proposed plan was refused as input. Inspect the repository again, then apply the new plan." },
    sign_in: { title: "Sign in required", message: "Your session has ended. Sign in again, then apply the plan." },
    unknown: { title: "Apply failed", message: "The plan could not be applied. Open the project to check its current state, then retry." },
  },
};

export function classifySourceError(error: unknown, context: SourceErrorContext = "inspect"): SourceErrorView {
  const kind = sourceErrorKind(error);
  return { kind, ...VIEWS[context][kind] };
}
