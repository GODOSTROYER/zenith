"use client";
/**
 * The one top bar (64px, bottom hairline, `bg1`), in the mode `resolveShell()`
 * gives the route:
 *
 *   workspace  mark · workspace name (switcher) · centre tabs · Ask Gimbal ·
 *              theme · avatar                                      (01, 02, 06, 30)
 *   project    mark · ← Projects / Atlas · environment pill · page actions ·
 *              Share · theme · avatar                              (05, 07–10, 14)
 *   project, no toolbar (setup, plan, draft) and focused
 *              mark · project or workspace name · page actions ·
 *              Share (project) · theme · avatar, or ✕ close        (03, 04, 34, 35a)
 *
 * Pages add controls only through `<TopBarActions>` (the `actions` node). The
 * project layout fills the `context` node with the environment pill, so the
 * pill keeps its project-data ancestry.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { ShareProject } from "@/components/workspace/share-project";
import { AskGimbal } from "./ask-gimbal";
import { AvatarMenu } from "./avatar-menu";
import { BrandDivider, BrandLink } from "./brand-link";
import { activeEntry, projectSlugOf, WORKSPACE_TABS } from "./destinations";
import { ProjectBreadcrumb, useProjectName } from "./project-breadcrumb";
import type { ShellMode } from "./shell-routes";
import { useShell } from "./shell-context";
import { ThemeSwitch } from "./theme-switch";
import { BAR_ICON } from "./chrome-styles";
import { WorkspaceSwitcher } from "./workspace-switcher";
import { WorkspaceTabs } from "./workspace-tabs";

export interface TopBarProps {
  mode: ShellMode;
  /** the `<TopBarActions>` destination */
  actionsRef: (node: HTMLDivElement | null) => void;
  /** the environment pill's destination (project level) */
  contextRef: (node: HTMLDivElement | null) => void;
}

/** A plain name beside the mark: the focused bars (03, 04, 34, 35a). */
function ContextName({ children }: { children: string | undefined }) {
  return children ? (
    <span className="min-w-0 truncate px-1 text-[15px] font-semibold text-ink lg:px-2">{children}</span>
  ) : (
    <span aria-hidden="true" className="h-4 w-24 animate-pulse rounded-ctl bg-inset" />
  );
}

export function TopBar({ mode, actionsRef, contextRef }: TopBarProps) {
  const pathname = usePathname() ?? "";
  const { boot } = useShell();
  const slug = projectSlugOf(pathname);
  const projectName = useProjectName(slug);
  const tabs = mode.level === "workspace" && mode.tabs;
  const onProjects = activeEntry(pathname, WORKSPACE_TABS)?.id === "projects";
  const projectBar = mode.level === "project" && mode.toolbar;
  const close = mode.level === "focused" ? mode.close : undefined;

  let left;
  if (projectBar) {
    left = (
      <>
        <ProjectBreadcrumb />
        <div ref={contextRef} className="ml-1 flex min-w-0 items-center empty:hidden lg:ml-4" />
      </>
    );
  } else if (mode.level === "workspace") {
    left = <WorkspaceSwitcher className="min-w-0" />;
  } else {
    // Focused: the project being set up, or the workspace.
    left = <ContextName>{slug ? projectName : boot?.workspace?.name}</ContextName>;
  }

  return (
    <header className="relative z-30 flex h-16 shrink-0 items-center gap-1 border-b border-line bg-bg1 px-3 lg:gap-0 lg:px-9">
      <div className="flex min-w-0 flex-1 items-center">
        <BrandLink className="mr-1 lg:mr-0" />
        <BrandDivider />
        {left}
      </div>

      {/* Centre tabs (desktop): Projects / Usage / Settings, centred on the window. */}
      {tabs && (
        <div className="pointer-events-none absolute inset-y-0 left-1/2 hidden -translate-x-1/2 lg:block">
          <WorkspaceTabs variant="bar" className="pointer-events-auto" />
        </div>
      )}

      <div className="flex shrink-0 items-center gap-1 lg:gap-4">
        <div ref={actionsRef} className="flex items-center gap-1 empty:hidden lg:gap-4" />
        {tabs && (
          <>
            <span className="hidden lg:contents">
              <AskGimbal variant="button" />
            </span>
            {/* Phone, on Projects: Gimbal and the other tabs as icons (01). */}
            {onProjects && (
              <span className="flex items-center lg:hidden">
                <AskGimbal variant="icon" />
                <WorkspaceTabs variant="icons" />
              </span>
            )}
          </>
        )}
        {projectBar && (
          <span className="hidden lg:contents">
            <AskGimbal variant="icon" />
          </span>
        )}
        {slug && mode.level === "project" && (
          <ShareProject slug={slug} name={projectName} />
        )}
        <ThemeSwitch />
        {close ? (
          <Link href={close} aria-label="Close" title="Close" className={BAR_ICON}>
            <X className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
          </Link>
        ) : (
          <AvatarMenu workspaces={mode.level !== "workspace"} className="lg:ml-1" />
        )}
      </div>
    </header>
  );
}
