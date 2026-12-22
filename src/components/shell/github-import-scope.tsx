"use client";
import { createContext, useCallback, useContext, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { BrandDivider, BrandLink } from "./brand-link";
import { ThemeSwitch } from "./theme-switch";
import { ProjectFrameFallback } from "./project-frame";
import { useProjectDataOptional } from "./project-context";
import { useJson } from "@/lib/client/api";
import { importEnvironment, type GithubImportScope } from "@/lib/view/github-import-scope";
import { buildProjectHref, type ProjectHrefParams } from "./use-project-href";

const Context = createContext<(GithubImportScope & { selectedEnvId: string }) | null>(null);
export const useFocusedGithubScope = () => useContext(Context);

/** In the real dedicated route this is the narrow scope; ordinary isolated component
 * callers may supply a project context, but UI code never receives workingManifest here. */
export function useGithubImportProject(): Pick<GithubImportScope, "project"> & {selectedEnvId: string} {
  const focused = useFocusedGithubScope();
  const outside = useProjectDataOptional();
  if (focused) return { project: focused.project, selectedEnvId: focused.selectedEnvId };
  if (outside) return { project: outside.project, selectedEnvId: outside.selectedEnvId };
  throw Error("GitHub import requires a scoped project.");
}

export function useFocusedGithubHref(slug: string, env: string) {
  return useCallback((view?: string, params?: ProjectHrefParams) => buildProjectHref(slug, view, params, env || undefined), [slug, env]);
}

/** This route does not mount ShellProvider, ProjectProvider or a project EventSource.
 * Its sole project-scope request cannot serialize a manifest, a colleague, or a cloud account. */
export function GithubImportScopeFrame({ slug, children }: { slug: string; children: ReactNode }) {
  const { data, error, loading, refresh } = useJson<GithubImportScope>(`/api/projects/${encodeURIComponent(slug)}/github-import-scope`, 10_000);
  const query = useSearchParams();
  let saved: string | null = null;
  if (data && typeof window !== "undefined") try { saved = window.localStorage.getItem(`zenith-env-${data.project.id}`); } catch { /* optional tab preference */ }
  const selectedEnvId = data ? importEnvironment(data.environmentIds, query.get("env"), saved) : "";
  if (!data || error) return <main className="min-h-dvh bg-canvas"><ProjectFrameFallback loading={loading && !error} message={error?.message} fix={error?.fix}/>{error && <div className="text-center"><button type="button" className="rounded-ctl px-3 py-2 text-sm underline" onClick={refresh}>Retry project</button></div>}</main>;
  return <Context.Provider value={{ ...data, selectedEnvId }}>
    <div data-dashboard-viewport="" className="flex h-dvh flex-col bg-bg0">
      <a href="#main" className="sr-only focus:not-sr-only">Skip to content</a>
      <header className="flex h-[60px] shrink-0 items-center gap-3 border-b border-line bg-bg1 px-5 lg:h-[70px] lg:px-9">
        <BrandLink/><BrandDivider/><Link prefetch={false} href={buildProjectHref(data.project.slug, "", undefined, selectedEnvId || undefined)} className="truncate text-sm font-medium text-ink">{data.project.name}</Link>
        <div className="ml-auto flex items-center gap-4"><ThemeSwitch/><Link prefetch={false} href="/account" className="text-sm text-ink-mute hover:text-ink">Account</Link></div>
      </header>
      <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto outline-none">{children}</main>
    </div>
  </Context.Provider>;
}
