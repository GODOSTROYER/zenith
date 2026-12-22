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
import type { ShellData } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { useShellOptional } from "@/components/shell/shell-context";

import { GITHUB_PROJECT_IMPORT_HREF, NON_ADMIN_REASON } from "@/lib/view/setup-github";

export const NEW_PROJECT_HREF = "/projects/new";

/** The primary Button's look, for the link (the kit's Button is a <button>). */
const PRIMARY_LINK =
  "ui-button inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-ctl border border-transparent bg-signal font-semibold text-on-signal " +
  "transition-colors duration-[var(--dur-fast)] hover:bg-signal-strong";

const SIZES = { md: "h-10 px-4 text-[14px]", lg: "h-11 px-5 text-[14px]" } as const;

export type FirstEntryAccess = { state: "checking" | "denied" | "unavailable" | "viewer" | "editor" | "admin"; retry?: () => void; signInHref?: string; identityKey?: string };
const signInHref = "/login?next=%2Foverview";
const usableId = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,159}$/i.test(value);

/** A fresh, scoped bootstrap gates navigation, not repository access, cloud placement or a server write. */
export function workspaceFirstEntryAccess(shell: ShellData | null, expectedWorkspaceId?: string): FirstEntryAccess {
  const retry = shell?.reload ? () => { void shell.reload?.().catch(() => {}); } : shell?.refresh;
  const boot = shell?.boot;
  const local = boot?.auth?.configured === false && boot.auth.localDemo === true && boot.user === null;
  const principal = local ? "local" : boot?.auth?.configured === true && boot.auth.localDemo !== true && usableId(boot.user?.id) ? boot.user.id : undefined;
  // Identity only keys UI state and manual focus restoration. It is not an access verdict and never enters DOM text.
  const identity = principal && usableId(boot?.workspace?.id) && (expectedWorkspaceId === undefined || expectedWorkspaceId === boot.workspace.id)
    ? {identityKey: JSON.stringify([boot.workspace.id, principal])} : {};
  const unavailable: FirstEntryAccess = { state: "unavailable", ...identity, ...(retry ? { retry } : {}) };
  const denied: FirstEntryAccess = { state: "denied" };
  if (!shell) return unavailable;
  if (shell.error) {
    if (shell.error.status === 401) return { ...denied, signInHref };
    if ([403, 404].includes(shell.error.status)) return denied;
    return unavailable; // Never reuse a cached admin from an unsuccessful refresh.
  }
  if (shell.loading) return { state: "checking", ...identity };
  if (!boot || !usableId(boot.workspace?.id) || typeof boot.auth?.configured !== "boolean") return unavailable;
  if (expectedWorkspaceId !== undefined && expectedWorkspaceId !== boot.workspace.id) return unavailable;
  const role = boot.role;
  if (!boot.auth.configured) {
    if (boot.auth.localDemo !== true || boot.user !== null) return unavailable;
    if (role === null) return { state: "admin", ...identity }; // Server-attested local demo only; never hosted without keys.
  } else {
    if (boot.auth.localDemo === true) return unavailable;
    if (boot.user === null) return { ...denied, signInHref };
    if (!usableId(boot.user?.id)) return unavailable;
    if (role === null) return denied;
  }
  return role === "admin" || role === "editor" || role === "viewer" ? { state: role, ...identity } : unavailable;
}

export function useWorkspaceFirstEntryAccess(expectedWorkspaceId?: string): FirstEntryAccess {
  return workspaceFirstEntryAccess(useShellOptional(), expectedWorkspaceId);
}
function shortfall(state: FirstEntryAccess["state"]): string | undefined {
  if (state === "admin" || state === "editor") return undefined;
  if (state === "viewer") return roleShortfall("editor", state, "Creating a project");
  return state === "checking" ? "Checking workspace access…" : "Workspace access hasn't been confirmed.";
}
export function useNewProjectShortfall(expectedWorkspaceId?: string) {
  return shortfall(useWorkspaceFirstEntryAccess(expectedWorkspaceId).state);
}

export function NewProjectButton({ size = "md", className, label = "New project", expectedWorkspaceId }: {
  size?: "md" | "lg"; className?: string; label?: string; expectedWorkspaceId?: string;
}) {
  const shortfall = useNewProjectShortfall(expectedWorkspaceId);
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
        {label}
      </Button>
    );
  return (
    <Link href={NEW_PROJECT_HREF} data-tour="new-project" className={cx(PRIMARY_LINK, SIZES[size], className)}>
      {icon}
      {label}
    </Link>
  );
}

/** Start from a repository without making new users find the first-service submenu. */
export function useGithubImportAccess(expectedWorkspaceId?: string): "checking" | "allowed" | "restricted" {
  const { state } = useWorkspaceFirstEntryAccess(expectedWorkspaceId);
  return state === "admin" ? "allowed" : state === "checking" ? "checking" : "restricted";
}

export function ImportGithubButton({ size = "md", primary = false, label = "Import from GitHub", expectedWorkspaceId }: {
  size?: "md" | "lg"; primary?: boolean; label?: string; expectedWorkspaceId?: string;
}) {
  const { state } = useWorkspaceFirstEntryAccess(expectedWorkspaceId);
  const icon = <GitBranch aria-hidden="true" className="h-4 w-4" />;
  if (state !== "admin") return <Button size={size} icon={icon} disabled disabledReason={state === "viewer" || state === "editor" ? NON_ADMIN_REASON : shortfall(state)}>{label}</Button>;
  return <Link href={GITHUB_PROJECT_IMPORT_HREF} data-tour={primary ? "first-github-import" : undefined} className={cx(primary ? PRIMARY_LINK : "ui-button inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-ctl border border-line bg-bg2 font-semibold text-ink hover:bg-inset", SIZES[size])}>{icon}{label}</Link>;
}
