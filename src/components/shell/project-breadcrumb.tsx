"use client";
/**
 * `← Projects / Atlas` — the left of the project bar (05, 07). The project name
 * opens a switcher when the workspace has more than one project; switching
 * lands on the same view of the other project. On phones the back arrow stands
 * alone and the separator goes (05 phone).
 *
 * Reads the project list from the workspace bootstrap, not the project payload,
 * so it draws while the project itself is still loading.
 */
import { useCallback, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, Check, ChevronDown } from "lucide-react";
import { MenuItem, Popover } from "@/components/ui/popover";
import { cx } from "@/lib/format";
import { projectPath, projectSlugOf } from "./destinations";
import { useShell } from "./shell-context";

/** The project's display name for a slug, from the bootstrap list. */
export function useProjectName(slug: string | undefined): string | undefined {
  const { boot } = useShell();
  if (!slug) return undefined;
  return boot?.projects.find((p) => p.slug === slug)?.name;
}

/** The part of the path after `/p/<slug>`, so switching keeps the view. */
function viewOf(pathname: string): string {
  const rest = /^\/p\/[^/]+\/?(.*)$/.exec(pathname)?.[1] ?? "";
  // Deep pages (a deployment, a setup step) belong to the old project; keep the section only.
  return rest.split("/")[0] ?? "";
}

export function ProjectBreadcrumb() {
  const pathname = usePathname() ?? "";
  const { boot } = useShell();
  const slug = projectSlugOf(pathname);
  const name = useProjectName(slug);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const projects = boot?.projects ?? [];
  const view = viewOf(pathname);

  const nameText = name ? (
    <span className="truncate">{name}</span>
  ) : (
    <span aria-hidden="true" className="inline-block h-4 w-16 animate-pulse rounded-ctl bg-inset" />
  );

  return (
    <nav aria-label="Project" data-tour="project-breadcrumb" className="flex min-w-0 items-center">
      <Link
        href="/overview"
        aria-label="Back to projects"
        className={cx(
          "inline-flex h-10 shrink-0 items-center gap-2 rounded-ctl px-1.5 text-[15px] text-ink-mute outline-none lg:px-2",
          "hover:text-ink focus-visible:ring-2 focus-visible:ring-focus [@media(pointer:coarse)]:h-11"
        )}
      >
        <ArrowLeft className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
        <span className="hidden lg:inline">Projects</span>
      </Link>
      <span aria-hidden="true" className="mx-2 hidden text-[15px] text-ink-faint lg:inline">
        /
      </span>
      {projects.length > 1 ? (
        <Popover
          open={open}
          onClose={close}
          label="Switch project"
          align="start"
          width={264}
          trigger={
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={open}
              aria-label={name ? `Project: ${name}. Switch project` : "Switch project"}
              onClick={() => setOpen((o) => !o)}
              className={cx(
                "group inline-flex h-10 min-w-0 max-w-[220px] items-center gap-1 rounded-ctl px-1.5 text-[17px] font-semibold text-ink outline-none",
                "hover:bg-inset focus-visible:ring-2 focus-visible:ring-focus [@media(pointer:coarse)]:h-11"
              )}
            >
              {nameText}
              <ChevronDown
                className="h-3.5 w-3.5 shrink-0 text-ink-faint opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 group-aria-expanded:opacity-100"
                aria-hidden="true"
              />
            </button>
          }
        >
          {projects.map((p) => (
            <MenuItem
              key={p.id}
              href={projectPath(p.slug, view)}
              onClick={close}
              icon={
                p.slug === slug ? (
                  <Check className="h-4 w-4 text-signal-text" aria-hidden="true" />
                ) : (
                  <span className="block h-4 w-4" aria-hidden="true" />
                )
              }
            >
              {p.name}
            </MenuItem>
          ))}
          <div role="none" className="my-1 border-t border-line" />
          <MenuItem href="/overview" onClick={close} icon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}>
            All projects
          </MenuItem>
        </Popover>
      ) : (
        <span className="inline-flex min-w-0 max-w-[220px] items-center px-1.5 text-[17px] font-semibold text-ink">{nameText}</span>
      )}
    </nav>
  );
}
