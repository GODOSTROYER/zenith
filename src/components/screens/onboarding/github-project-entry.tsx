import { useId } from "react";
import Link from "next/link";
import { ArrowRight, GitBranch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GITHUB_PROJECT_IMPORT_HREF, isWorkspaceAdmin, NON_ADMIN_REASON } from "@/lib/view/setup-github";
import type { Bootstrap } from "./types";

interface Props {
  boot: Bootstrap;
  /** An explicit choice from this guide. Never silently pick the first project. */
  projectId?: string;
  blockedReason?: string;
  hasUnsavedInput?: boolean;
}

/** Guided import is separate from both GitHub sign-in and standalone Gimbal analysis. */
export function GithubProjectEntry({ boot, projectId, blockedReason, hasUnsavedInput }: Props) {
  const titleId = useId();
  const reasonId = useId();
  const project = projectId
    ? boot.projects.find((p) => p.id === projectId && p.workspaceId === boot.workspace.id && /^[a-z0-9][a-z0-9-]*$/.test(p.slug))
    : undefined;
  const reason = !isWorkspaceAdmin(boot.role, boot.auth.configured) ? NON_ADMIN_REASON
    : blockedReason ?? (projectId && !project ? "This project is no longer available in this workspace. Choose a project again in Overview." : undefined);
  const href = project ? `/p/${encodeURIComponent(project.slug)}/setup/github` : GITHUB_PROJECT_IMPORT_HREF;
  return (
    <section aria-labelledby={titleId} className="rounded-card border border-control-line bg-bg2 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <GitBranch aria-hidden="true" className="h-4 w-4 shrink-0 text-signal-text" />
        <h2 id={titleId} className="text-sm font-semibold text-ink">Start with your GitHub repository</h2>
      </div>
      <p className="mt-2 max-w-[65ch] text-[13px] leading-relaxed text-ink-mute">
        {projectId && !project ? "Choose a project in your current workspace." : project
          ? <>Continue in <strong className="font-medium text-ink">{project.name}</strong>.</>
          : <>Name a new project in <strong className="font-medium text-ink">{boot.workspace.name}</strong>.</>}
        {" "}Choose a repository and branch through the GitHub App, then review the detected infrastructure before adding a service to your draft. Importing does not deploy anything.
      </p>
      {reason ? (
        <>
          <Button type="button" size="sm" className="mt-3" disabled disabledReason={reason} aria-describedby={reasonId}>Import from GitHub</Button>
          <p id={reasonId} className="mt-2 text-xs text-ink-mute">{reason}</p>
        </>
      ) : (
        <>
          {hasUnsavedInput && <p className="mt-2 text-xs text-warn">Opening the GitHub flow leaves the unsaved entries on this page behind.</p>}
          <Link href={href} className="mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-ctl text-[13px] font-semibold text-signal-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
            Import from GitHub <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
          </Link>
        </>
      )}
    </section>
  );
}
