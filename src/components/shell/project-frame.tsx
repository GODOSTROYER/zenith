"use client";
/**
 * The project's share of the chrome, rendered inside the project provider so
 * every control reads the real project payload:
 *
 * - the environment pill, portalled into the top bar's context node;
 * - the project toolbar (hosting · view tabs · cost + Add service) on routes
 *   `resolveShell()` gives a toolbar; focused flows (setup, plan, draft,
 *   cloud accounts) have none;
 * - the `<ToolbarRight>` destination for this subtree.
 *
 * The project subtree is never remounted by the chrome: changing environment
 * or opening a menu leaves the page's state alone.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChromeSlotsContext, useChromeSlots, type ChromeSlots } from "./chrome-slot";
import { EnvironmentPill } from "./environment-pill";
import { useProjectData } from "./project-context";
import { ProjectToolbar } from "./project-toolbar";
import { ScreenLoading } from "./screen-loading";
import { resolveShell } from "./shell-routes";

export function ProjectFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "";
  const outer = useChromeSlots();
  const { project, selectedEnv } = useProjectData();
  const register = outer.registerHeaderEnvironment;
  const envId = selectedEnv?.id;
  useEffect(() => {
    if (envId) return register({ slug: project.slug, envId });
  }, [register, project.slug, envId]);
  const mode = resolveShell(pathname);
  const toolbar = mode.level === "project" && mode.toolbar;
  const [toolbarRight, setToolbarRight] = useState<HTMLDivElement | null>(null);
  const [claims, setClaims] = useState(0);
  const slotRef = useCallback((node: HTMLDivElement | null) => setToolbarRight(node), []);
  const claimToolbarRight = useCallback(() => {
    setClaims((n) => n + 1);
    return () => setClaims((n) => n - 1);
  }, []);

  const slots = useMemo<ChromeSlots>(
    () => ({ ...outer, toolbarRight: toolbar ? toolbarRight : null, toolbarRightClaims: claims, claimToolbarRight }),
    [outer, toolbar, toolbarRight, claims, claimToolbarRight]
  );

  return (
    <ChromeSlotsContext.Provider value={slots}>
      {toolbar && outer.environment && createPortal(<EnvironmentPill />, outer.environment)}
      <div className="flex h-full min-h-0 min-w-0 flex-col">
        {toolbar && <ProjectToolbar slot={slotRef} />}
        <div className="min-h-0 min-w-0 flex-1 bg-bg0">{children}</div>
      </div>
    </ChromeSlotsContext.Provider>
  );
}

/** While the project payload loads, or when it cannot be opened. */
export function ProjectFrameFallback({ loading, message, fix }: { loading: boolean; message?: string; fix?: string }) {
  if (loading) return <ScreenLoading label="project" variant="canvas" />;
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="max-w-[480px] border-t border-line pt-6">
        <p className="mb-3 text-[12px] text-err">Project unavailable</p>
        <h1 className="app-page-title">{message ?? "We couldn’t open this project"}</h1>
        <p className="mt-3 text-[14px] leading-relaxed text-ink-mute">
          {fix ?? "Check the URL, or choose a project from your workspace overview."}
        </p>
        <Link href="/overview" className="mt-6 inline-flex min-h-9 items-center text-[13px] font-medium text-signal-text hover:underline">
          Return to Projects →
        </Link>
      </div>
    </div>
  );
}
