"use client";
/**
 * "New project" (01 header, 02 hero) → the New project flow (03).
 *
 * Creating a project needs the editor role (`project.create`); a viewer sees
 * the button disabled with the reason, never a link that would be refused.
 * `data-tour="new-project"` is the anchor the workspace tour (54) points at.
 */
import Link from "next/link";
import { Plus } from "lucide-react";
import { cx } from "@/lib/format";
import { roleShortfall } from "@/lib/domain/roles";
import { Button } from "@/components/ui/button";
import { useShellOptional } from "@/components/shell/shell-context";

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
