/** Non-secret GitHub source identifiers. Tokens exist only inside access callbacks. */
export interface GithubRepository { owner: string; repo: string }
export interface GithubAccessScope extends GithubRepository {
  workspaceId?: string;
  environmentId?: string;
  /** Explicit browser source selection; omitted only by legacy internal callers. */
  accessKind?: "public" | "installed";
  signal?: AbortSignal;
}
export interface GithubSourceBinding extends GithubRepository {
  workspaceId: string;
  appId: string;
  installationId: number;
  repositoryId: number;
  version: number;
}
export interface GithubAppConfig {
  appId: string;
  privateKeyFile: string;
  clientId?: string;
  clientSecretFile?: string;
}
/**
 * Provider outcomes a person can act on. They refine a failure without changing its
 * `code`, so every existing caller that switches on `code` keeps its behaviour; the
 * readable text travels in `detail`, which the HTTP layer already prefers.
 */
export type GithubFailureReason = "not_found" | "no_access" | "rate_limited" | "too_large" | "empty";
export interface GithubFailure {
  reason: GithubFailureReason;
  /** Seconds until GitHub accepts requests again, when GitHub said so. */
  retryAfterSeconds?: number;
}
export class GithubSourceError extends Error {
  readonly failure?: GithubFailure;
  constructor(readonly code: "invalid" | "unavailable" | "refused" | "conflict", readonly detail?: string, failure?: GithubFailure) {
    super({ invalid: "GitHub source input is invalid.", unavailable: "GitHub source access could not be confirmed.", refused: "GitHub source access was refused.", conflict: "GitHub source binding changed; start again." }[code]);
    this.name = "GithubSourceError";
    if (failure) this.failure = Object.freeze({ ...failure });
  }
  get reason(): GithubFailureReason | undefined { return this.failure?.reason; }
}

const MIB = 1024 * 1024;
const shown = (value: string) => value.length > 100 ? `${value.slice(0, 100)}…` : value;
/**
 * A readable provider failure. Only validated coordinates (owner/repo, ref) and numbers
 * are interpolated: never a provider response body, header value or credential.
 */
export function githubFailure(reason: GithubFailureReason, context: { repository?: string; ref?: string; scope?: "repository" | "ref" | "either"; retryAfterSeconds?: number; limitBytes?: number; expanded?: boolean } = {}): GithubSourceError {
  const repo = context.repository ? shown(context.repository) : "the repository";
  let text: string;
  if (reason === "not_found") {
    const ref = context.ref ? shown(context.ref) : undefined;
    text = context.scope === "ref" && ref ? `GitHub could not find the ref '${ref}' in ${repo}.`
      : context.scope === "repository" || !ref ? `GitHub could not find ${repo}. Check the owner and name; if the repository is private, install the Zenith GitHub App on it to connect.`
      : `GitHub could not find ${repo} or the ref '${ref}'.`;
  } else if (reason === "no_access") {
    text = "This repository is private. Install the Zenith GitHub App on it to connect.";
  } else if (reason === "empty") {
    text = `GitHub reports no commits in ${repo}. Push a commit that includes a Dockerfile, then check again.`;
  } else if (reason === "rate_limited") {
    const wait = context.retryAfterSeconds;
    text = wait !== undefined && Number.isFinite(wait) ? `GitHub rate limit reached; try again in ${Math.max(1, Math.ceil(wait))} seconds.` : "GitHub rate limit reached; try again in a few minutes.";
  } else {
    const limit = context.limitBytes && context.limitBytes > 0 ? `${Math.round(context.limitBytes / MIB)} MiB` : undefined;
    text = context.expanded
      ? `The repository archive expands past Zenith's ${limit ?? "decompressed size"} limit.`
      : `The repository archive is larger than Zenith's ${limit ?? "download size"} limit.`;
  }
  const retryAfterSeconds = reason === "rate_limited" && context.retryAfterSeconds !== undefined && Number.isFinite(context.retryAfterSeconds) ? Math.max(1, Math.ceil(context.retryAfterSeconds)) : undefined;
  return new GithubSourceError("unavailable", text, { reason, ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}) });
}
/** Browser-safe check that a server message is one of the readable provider failures above. */
export function isGithubFailureMessage(message: string): boolean {
  return /^(GitHub could not find |GitHub reports no commits in |This repository is private\. Install the Zenith GitHub App|GitHub rate limit reached; try again in |The repository archive (is larger than|expands past) Zenith's )/.test(message);
}
export function repository(owner: string, repo: string): GithubRepository {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(repo) || [".", ".."].includes(repo)) throw new GithubSourceError("invalid");
  return { owner: owner.toLowerCase(), repo: repo.toLowerCase() };
}
export function identifier(value: string): string {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(value)) throw new GithubSourceError("invalid");
  return value;
}
export function numericId(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) throw new GithubSourceError("invalid");
  return value;
}

/** Remembered authority cannot become anonymous when a binding disappears. */
export interface GithubImmutableSource extends GithubRepository {
  repositoryId: number;
  commitSha: string;
  binding: Pick<GithubSourceBinding, "appId" | "installationId" | "repositoryId" | "version"> | null;
}
export interface GithubImmutableSourceRequest extends GithubAccessScope {
  workspaceId: string;
  ref: string;
  expected?: GithubImmutableSource;
}
