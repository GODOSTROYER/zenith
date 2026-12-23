"use client";
/**
 * 33 Connect GitHub — browser calls over the existing GitHub App routes
 * (`/api/platform/v1/github/*`, all `workspaceRole: "admin"`, same-origin
 * session only). Nothing here is new backend: the same requests
 * `components/sources/repository-picker.tsx`, `p/[slug]/repository` and
 * `platform/source/source-panel.tsx` make, with the workspace header.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/client/api";
import { lostReadAccess } from "@/lib/client/read-recovery";
import type { importInspectionResponse } from "@/lib/sources/github/import-inspection";
import type { GithubBindingRead, GithubBindingSummary } from "@/lib/view/setup-github";

const BASE = "/api/platform/v1/github";

function init(workspaceId: string, extra?: RequestInit): RequestInit {
  return { credentials: "same-origin", ...extra, headers: { "x-zenith-workspace": workspaceId, ...(extra?.headers ?? {}) } };
}

export interface BindingList {
  appConfigured: boolean;
  bindings: GithubBindingSummary[];
  nextCursor: string | null;
}

export async function readBindings(workspaceId: string, signal?: AbortSignal, cursor?: string): Promise<BindingList> {
  const result = await api<BindingList>(`${BASE}/binding${cursor ? `?${new URLSearchParams({ cursor })}` : ""}`, init(workspaceId, { signal }));
  if (!Array.isArray(result?.bindings) || typeof result.appConfigured !== "boolean") throw new Error("Invalid repository inventory");
  return result;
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
): Promise<{ branches: GithubBranch[]; defaultBranch?: string; nextCursor?: string | null }> {
  const query = new URLSearchParams({ bindingId, ...(cursor ? { cursor } : { includeDefault: "1" }) });
  return api(`${BASE}/branches?${query}`, init(workspaceId, { signal }));
}

/** Use the same browser-safe result (including the optional infrastructure plan) as Source. */
type ProjectImportResponse = Awaited<ReturnType<typeof importInspectionResponse>>;
/** Older responders can omit the projection: surface unverified, never infer from the client manifest. */
export type GithubInspection = Omit<ProjectImportResponse,"plan"|"importConfiguration"|"reviewChecks"|"runtimePreview"> & {
  plan?: ProjectImportResponse["plan"]; importConfiguration?: ProjectImportResponse["importConfiguration"]; reviewChecks?: ProjectImportResponse["reviewChecks"]; runtimePreview?: ProjectImportResponse["runtimePreview"];
};

/** Static build detection on a connected repository at a ref (nothing is executed). */
export function inspectRepository(
  workspaceId: string,
  input: { projectId: string; repository: string; ref: string; root?: string; contextDir?: string; commit?: string },
  signal?: AbortSignal
): Promise<GithubInspection> {
  const query = new URLSearchParams({
    importProject: input.projectId, importBranch: input.ref,
    repository: input.repository,
    accessKind: "installed",
    ref: input.commit ?? input.ref,
    root: input.root ?? "",
    contextDir: input.contextDir ?? "",
  });
  return api<GithubInspection>(`${BASE}/inspect?${query}`, init(workspaceId, { signal }));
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
        setRead({ status: "ready", appConfigured: out.appConfigured, bindings: out.bindings, hasMore: Boolean(out.nextCursor) });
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
    } catch (err) {
      if (!signal.aborted) {
        const message = describe(err);
        if (err instanceof ApiError && lostReadAccess(err)) {
          setNext(null);
          setRead({ status: "error", message });
        } else setPageError(message);
      }
    } finally { if (!signal.aborted) { busy.current = false; setLoadingMore(false); } }
  };
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { read: enabled ? read : null, retry, more: !!next, loadingMore, pageError, loadMore };
}
