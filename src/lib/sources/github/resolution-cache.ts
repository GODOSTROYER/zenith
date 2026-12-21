/**
 * Small, bounded, in-process memo of GitHub *provider metadata*: owner/repo -> {id, private}
 * and (repository, ref) -> commit. It only lets a caller skip the GitHub HTTP read; it is never
 * authority. Every access still runs the binding/state checks against the database, and the
 * identity checks (binding repository id, remembered expectation, revoked-grant state) are
 * re-applied to a cached value exactly as to a fetched one.
 *
 * - Keys carry the workspace, the access kind and the exact binding authority (App, installation,
 *   repository id, binding version), so a value read with one grant is never reused by another
 *   workspace or another grant, and a re-bound or revoked binding misses.
 * - Only values that passed validation are stored; refusals and provider errors never are.
 * - Repository metadata lives 5 minutes; a branch/tag resolution 30 seconds; a full commit SHA
 *   (which can only resolve to itself) 5 minutes.
 * - At most 500 entries, least-recently-used first out.
 */
import type { GithubSourceBinding } from "./types";

export interface GithubRepositoryMetadata { id: number; private: boolean }
export interface GithubResolutionCacheOptions {
  maxEntries?: number;
  repositoryTtlMs?: number;
  movingRefTtlMs?: number;
  commitTtlMs?: number;
  /** Injectable clock for tests. */
  now?: () => number;
}
export interface GithubResolutionScope {
  workspaceId: string;
  accessKind: "public" | "installed" | undefined;
  owner: string;
  repo: string;
  authority: Pick<GithubSourceBinding, "appId" | "installationId" | "repositoryId" | "version"> | null;
}

const SHA = /^[a-f0-9]{40}$/;

export class GithubResolutionCache {
  private readonly entries = new Map<string, { value: unknown; expiresAt: number }>();
  private readonly max: number;
  private readonly repositoryTtl: number;
  private readonly movingRefTtl: number;
  private readonly commitTtl: number;
  private readonly now: () => number;
  constructor(options: GithubResolutionCacheOptions = {}) {
    this.max = Math.max(1, options.maxEntries ?? 500);
    this.repositoryTtl = options.repositoryTtlMs ?? 5 * 60_000;
    this.movingRefTtl = Math.min(options.movingRefTtlMs ?? 30_000, 60_000);
    this.commitTtl = options.commitTtlMs ?? 5 * 60_000;
    this.now = options.now ?? Date.now;
  }
  get size(): number { return this.entries.size; }
  clear(): void { this.entries.clear(); }

  repository(scope: GithubResolutionScope): GithubRepositoryMetadata | undefined {
    const value = this.get(repositoryKey(scope));
    return value && typeof value === "object" ? value as GithubRepositoryMetadata : undefined;
  }
  rememberRepository(scope: GithubResolutionScope, value: GithubRepositoryMetadata): void {
    this.set(repositoryKey(scope), Object.freeze({ id: value.id, private: value.private }), this.repositoryTtl);
  }
  commit(scope: GithubResolutionScope, repositoryId: number, ref: string): string | undefined {
    const value = this.get(commitKey(scope, repositoryId, ref));
    return typeof value === "string" ? value : undefined;
  }
  rememberCommit(scope: GithubResolutionScope, repositoryId: number, ref: string, commitSha: string): void {
    if (!SHA.test(commitSha)) return;
    this.set(commitKey(scope, repositoryId, ref), commitSha, SHA.test(ref) ? this.commitTtl : this.movingRefTtl);
  }

  private get(key: string): unknown {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    if (entry.expiresAt <= this.now()) return undefined;
    this.entries.set(key, entry); // most recently used last
    return entry.value;
  }
  private set(key: string, value: unknown, ttl: number): void {
    if (ttl <= 0) return;
    this.entries.delete(key);
    const now = this.now();
    if (this.entries.size >= this.max) for (const [k, e] of this.entries) if (e.expiresAt <= now) this.entries.delete(k);
    while (this.entries.size >= this.max) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, { value, expiresAt: now + ttl });
  }
}

function repositoryKey(scope: GithubResolutionScope): string {
  const a = scope.authority;
  return JSON.stringify(["repo", scope.workspaceId, scope.accessKind ?? "unspecified", scope.owner, scope.repo,
    a ? [a.appId, a.installationId, a.repositoryId, a.version] : null]);
}
function commitKey(scope: GithubResolutionScope, repositoryId: number, ref: string): string {
  return JSON.stringify(["commit", repositoryKey(scope), repositoryId, ref]);
}

/** Process-wide cache for the production transport. Injected transports bring their own (or none). */
export const defaultGithubResolutionCache = new GithubResolutionCache();
