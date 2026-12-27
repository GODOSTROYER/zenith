"use client";
/**
 * 33 Connect GitHub — browser calls over the existing GitHub App routes
 * (`/api/platform/v1/github/*`, all `workspaceRole: "admin"`, same-origin
 * session only), with the workspace header.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client/api";
import type { SourceInspection } from "@/components/sources/repository-picker";
import type { ImportReviewList } from "@/lib/view/setup-import-review";
import type { GithubBindingRead, GithubBindingSummary } from "@/lib/view/setup-github";

const BASE = "/api/platform/v1/github";

function init(workspaceId: string, extra?: RequestInit): RequestInit {
  return { credentials: "same-origin", ...extra, headers: { "x-zenith-workspace": workspaceId, ...(extra?.headers ?? {}) } };
}

export interface BindingList {
  appConfigured: boolean;
  bindings: GithubBindingSummary[];
  nextCursor: string | null;
  /** An organization owner still has to approve the GitHub App. */
  pendingApproval?: { requestedAt: string };
}

export function readBindings(workspaceId: string, signal?: AbortSignal, cursor?: string): Promise<BindingList> {
  return api<BindingList>(`${BASE}/binding${cursor ? `?${new URLSearchParams({ cursor })}` : ""}`, init(workspaceId, { signal }));
}

export interface GithubBranch {
  name: string;
  commitSha: string;
  protected: boolean;
}

export function readBranches(
  workspaceId: string,
  bindingId: string,
  signal?: AbortSignal,
  cursor?: string
): Promise<{ branches: GithubBranch[]; defaultBranch?: string; archived?: boolean; nextCursor?: string | null }> {
  const query = new URLSearchParams({ bindingId, ...(cursor ? { cursor } : { includeDefault: "1" }) });
  return api(`${BASE}/branches?${query}`, init(workspaceId, { signal }));
}

/** Use the same browser-safe result (including the optional infrastructure plan) as Source. */
export type GithubInspection = SourceInspection;

/**
 * Static build detection on a connected repository at a ref (nothing is executed). An absent folder, Dockerfile or
 * build folder is left for the server to detect; naming one asks for exactly that one.
 */
export function inspectRepository(
  workspaceId: string,
  input: { repository: string; ref: string; root?: string; commit?: string; dockerfile?: string; contextDir?: string },
  signal?: AbortSignal
): Promise<GithubInspection> {
  const query = new URLSearchParams({
    repository: input.repository,
    accessKind: "installed",
    detail: "1",
    ref: input.commit ?? input.ref,
    ...(input.root !== undefined ? { root: input.root } : {}),
    ...(input.dockerfile !== undefined ? { dockerfile: input.dockerfile } : {}),
    ...(input.contextDir !== undefined ? { contextDir: input.contextDir } : {}),
  });
  return api<GithubInspection>(`${BASE}/inspect?${query}`, init(workspaceId, { signal }));
}

/** What the draft builds from GitHub, with its open questions and source access. */
export function readImportReview(workspaceId: string, projectId: string, signal?: AbortSignal): Promise<ImportReviewList> {
  return api(`${BASE}/build-draft?${new URLSearchParams({ projectId })}`, init(workspaceId, { signal }));
}
/** Inspect one service's pinned commit and keep the findings with the draft. Admins only. */
export function inspectImport(workspaceId: string, body: { projectId: string; serviceId: string; branch?: string; root?: string }): Promise<ImportReviewList> {
  return api(`${BASE}/build-draft?step=inspect`, init(workspaceId, { method: "POST", body: JSON.stringify(body) }));
}
/** Accept exactly the questions that were shown. */
export function acknowledgeImport(workspaceId: string, body: { projectId: string; serviceId: string; digest: string }): Promise<ImportReviewList> {
  return api(`${BASE}/build-draft?step=acknowledge`, init(workspaceId, { method: "POST", body: JSON.stringify(body) }));
}
/** Stop waiting for an organization owner's approval. */
export function dismissApproval(workspaceId: string): Promise<{ dismissed: boolean }> {
  return api(`${BASE}/discovery`, init(workspaceId, { method: "POST", body: JSON.stringify({ dismissApproval: true }) }));
}

export interface ProjectSourceView {
  projectId: string;
  bindingId: string;
  repository: string;
  ref: string;
  root: string;
  contextDir: string;
  revoked?: boolean;
  version: number;
}

export function readProjectSource(
  workspaceId: string,
  projectId: string,
  signal?: AbortSignal
): Promise<{ source: ProjectSourceView | null; version: number }> {
  const query = new URLSearchParams({ projectId });
  return api(`${BASE}/project-source?${query}`, init(workspaceId, { signal }));
}

/** Attach a connected repository to the project (as `p/[slug]/repository` does). */
export function attachProjectSource(
  workspaceId: string,
  body: { projectId: string; bindingId: string; expectedVersion: number; ref: string; root: string; contextDir: string }
): Promise<{ source: ProjectSourceView; version: number }> {
  return api(`${BASE}/project-source`, init(workspaceId, { method: "POST", body: JSON.stringify(body) }));
}

/**
 * Install-first GitHub App discovery: returns the github.com install URL.
 * The server only accepts `/platform/source` or `/platform/coding-agent` as a
 * return path, and the discovery callback always lands on `/platform/source`,
 * where the admin picks repositories; see the screen's note.
 */
export function beginGithubInstall(workspaceId: string): Promise<{ installUrl: string }> {
  return api(`${BASE}/discovery`, init(workspaceId, { method: "POST", body: JSON.stringify({ returnTo: "/platform/source" }) }));
}

/** GitHub is the only destination an install link may send the browser to. */
export function isGithubUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.origin === "https://github.com" && !url.username && !url.password;
  } catch {
    return false;
  }
}

/**
 * The binding read as a `GithubBindingRead`, with a retry. `enabled: false`
 * (non-admins — the route is admin-only) skips the request and returns null.
 */
export function useGithubBindings(
  workspaceId: string,
  enabled: boolean,
  describeError: (error: unknown) => string
): { read: GithubBindingRead | null; retry: () => void; more: boolean; loadingMore: boolean; pageError?: string; loadMore: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<GithubBindingRead>({ status: "loading" });
  const [next, setNext] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pageError, setPageError] = useState<string>();
  const pending = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const describe = useCallback((error: unknown) => describeError(error), [describeError]);

  useEffect(() => {
    const controller = new AbortController();
    pending.current = controller;
    setNext(null); setPageError(undefined); busy.current = false; setLoadingMore(false);
    setRead({ status: "loading" });
    if (enabled) readBindings(workspaceId, controller.signal)
      .then((out) => {
        if (controller.signal.aborted) return;
        setNext(out.nextCursor);
        setRead({ status: "ready", appConfigured: out.appConfigured, bindings: out.bindings, hasMore: Boolean(out.nextCursor), ...(out.pendingApproval ? { pendingApproval: out.pendingApproval } : {}) });
      })
      .catch((error: unknown) => { if (!controller.signal.aborted) setRead({ status: "error", message: describe(error) }); });
    return () => controller.abort();
  }, [workspaceId, enabled, attempt, describe]);

  const loadMore = async () => {
    const signal = pending.current?.signal;
    if (!enabled || !signal || signal.aborted || !next || busy.current) return;
    busy.current = true; setLoadingMore(true); setPageError(undefined);
    try {
      const out = await readBindings(workspaceId, signal, next);
      if (signal.aborted) return;
      if (out.nextCursor === next) throw new Error("Repository list did not advance. Refresh and retry.");
      setNext(out.nextCursor);
      setRead(prior => prior.status !== "ready" ? prior : ({ ...prior, appConfigured: out.appConfigured,
        bindings: [...new Map([...prior.bindings, ...out.bindings].map(b => [b.bindingId, b])).values()], hasMore: Boolean(out.nextCursor) }));
    } catch (err) { if (!signal.aborted) setPageError(describe(err)); }
    finally { if (!signal.aborted) { busy.current = false; setLoadingMore(false); } }
  };
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { read: enabled ? read : null, retry, more: !!next, loadingMore, pageError, loadMore };
}
