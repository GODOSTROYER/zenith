"use client";
/**
 * "New project" (01 header, 02 hero) → the New project flow (03).
 *
 * Creating a project needs the editor role (`project.create`); a viewer sees
 * the button disabled with the reason, never a link that would be refused.
 * `data-tour="new-project"` is the anchor the workspace tour (54) points at.
 */
import Link from "next/link";
import { GitBranch, Plus } from "lucide-react";
import { cx } from "@/lib/format";
import { roleShortfall } from "@/lib/domain/roles";
import { Button } from "@/components/ui/button";
import { useShellOptional } from "@/components/shell/shell-context";

import { GITHUB_PROJECT_IMPORT_HREF, isWorkspaceAdmin, NON_ADMIN_REASON } from "@/lib/view/setup-github";

export const NEW_PROJECT_HREF = "/projects/new";

/** The primary Button's look, for the link (the kit's Button is a <button>). */
const PRIMARY_LINK =
  "ui-button inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-ctl border border-transparent bg-signal font-semibold text-on-signal " +
  "transition-colors duration-[var(--dur-fast)] hover:bg-signal-strong";

const SIZES = { md: "h-10 px-4 text-[14px]", lg: "h-11 px-5 text-[14px]" } as const;

/** The sentence a viewer is shown, or undefined when the caller may create projects. */
export function useNewProjectShortfall(): string | undefined {
  const role = useShellOptional()?.boot?.role;
  return roleShortfall("editor", role, "Creating a project");
}

export function NewProjectButton({ size = "md", className }: { size?: "md" | "lg"; className?: string }) {
  const shortfall = useNewProjectShortfall();
  const icon = <Plus aria-hidden="true" className="h-4 w-4" />;
  if (shortfall)
    return (
      <Button
        variant="primary"
        size={size}
        icon={icon}
        disabled
        disabledReason={shortfall}
        data-tour="new-project"
        className={className}
      >
        New project
      </Button>
    );
  return (
    <Link href={NEW_PROJECT_HREF} data-tour="new-project" className={cx(PRIMARY_LINK, SIZES[size], className)}>
      {icon}
      New project
    </Link>
  );
}

/** Start from a repository without making new users find the first-service submenu. */
export function useGithubImportAccess(): "checking" | "allowed" | "restricted" {
  const boot = useShellOptional()?.boot;
  if (!boot) return "checking";
  return isWorkspaceAdmin(boot.role, boot.auth?.configured ?? true) ? "allowed" : "restricted";
}

export function ImportGithubButton({ size = "md", primary = false }: { size?: "md" | "lg"; primary?: boolean }) {
  const access = useGithubImportAccess();
  const icon = <GitBranch aria-hidden="true" className="h-4 w-4" />;
  if (access !== "allowed") return <Button size={size} icon={icon} disabled disabledReason={access === "checking" ? "Loading your workspace…" : NON_ADMIN_REASON}>Import from GitHub</Button>;
  return <Link href={GITHUB_PROJECT_IMPORT_HREF} data-tour={primary ? "first-github-import" : undefined} className={cx(primary ? PRIMARY_LINK : "ui-button inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-ctl border border-line bg-bg2 font-semibold text-ink hover:bg-inset", SIZES[size])}>{icon}Import from GitHub</Link>;
}
