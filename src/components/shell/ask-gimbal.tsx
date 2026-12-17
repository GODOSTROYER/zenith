"use client";
/**
 * "Ask Gimbal" — the one entry point to Gimbal from anywhere (D13).
 *
 * On a project route it is a link to the `gimbal` canvas panel of that project,
 * keeping the selected environment and carrying an optional prefilled question
 * (`ask`) and `context`. At workspace level there is no project to plan for, so
 * it opens a small popover listing the workspace's projects ("Ask about Atlas").
 *
 * Every slice uses it — top bar, panel footers ("Explain with Gimbal"), empty
 * states — so it takes no layout opinions beyond its three variants.
 */
import { useCallback, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { GimbalMark } from "@/components/marks";
import { MenuItem, MenuNote, Popover } from "@/components/ui/popover";
import { cx } from "@/lib/format";
import { buildProjectHref } from "./use-project-href";
import { projectSlugOf } from "./destinations";
import { useProjectDataOptional } from "./project-context";
import { useShellOptional } from "./shell-context";
import { BAR_BUTTON, BAR_ICON } from "./chrome-styles";

export type AskGimbalVariant = "button" | "icon" | "link";

export interface AskGimbalProps {
  /** button: bordered "∞ Ask Gimbal" (01); icon: the mark alone (14, phone 01); link: accent text */
  variant?: AskGimbalVariant;
  /** Actual project selection when portalling is not possible in the global header. */
  projectEnvironment?: string;
  /** a prefilled question for the panel */
  ask?: string;
  /** what the question is about, e.g. "service:api" or "deployment:dep_1" */
  context?: string;
  /** the visible label of the button and link variants */
  children?: ReactNode;
  className?: string;
}

const LINK =
  "inline-flex min-h-9 items-center gap-1.5 rounded-ctl text-[14px] font-semibold text-signal-text outline-none " +
  "underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-focus";

function look(variant: AskGimbalVariant, className?: string) {
  return cx(variant === "button" ? BAR_BUTTON : variant === "icon" ? BAR_ICON : LINK, className);
}

/** The gimbal panel href for a project, keeping the environment when it is that project's. */
export function gimbalHref(slug: string, opts: { ask?: string; context?: string; env?: string } = {}): string {
  return buildProjectHref(slug, "", { panel: "gimbal", ask: opts.ask, context: opts.context }, opts.env);
}

export function AskGimbal({ variant = "button", projectEnvironment, ask, context, children, className }: AskGimbalProps) {
  const pathname = usePathname();
  const project = useProjectDataOptional();
  const shell = useShellOptional();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  const label = children ?? "Ask Gimbal";
  const accessible = typeof label === "string" ? label : "Ask Gimbal";
  const body = (
    <>
      <GimbalMark size={variant === "icon" ? 22 : 20} />
      {variant === "icon" ? <span className="sr-only">{accessible}</span> : <span>{label}</span>}
    </>
  );

  // Project route: straight to the panel, in the environment being looked at.
  const slug = project?.project.slug ?? projectSlugOf(pathname);
  if (slug) {
    const env = project && project.project.slug === slug ? project.selectedEnvId : projectEnvironment;
    return (
      <Link
        href={gimbalHref(slug, { ask, context, env })}
        data-tour="ask-gimbal"
        title={variant === "icon" ? accessible : undefined}
        className={look(variant, className)}
      >
        {body}
      </Link>
    );
  }

  // Workspace level: choose the project to ask about.
  const projects = shell?.boot?.projects;
  return (
    <Popover
      open={open}
      onClose={close}
      label="Ask Gimbal about a project"
      width={288}
      trigger={
        <button
          type="button"
          data-tour="ask-gimbal"
          aria-haspopup="menu"
          aria-expanded={open}
          title={variant === "icon" ? accessible : undefined}
          onClick={() => setOpen((o) => !o)}
          className={look(variant, className)}
        >
          {body}
        </button>
      }
    >
      <MenuNote>Gimbal plans changes inside one project. Choose the project to ask about.</MenuNote>
      {projects === undefined ? (
        <MenuNote>Loading this workspace…</MenuNote>
      ) : projects.length === 0 ? (
        <MenuItem href="/projects/new" onClick={close} icon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}>
          Create a project first
        </MenuItem>
      ) : (
        projects.map((p) => (
          <MenuItem
            key={p.id}
            href={gimbalHref(p.slug, { ask, context })}
            onClick={close}
            icon={<GimbalMark size={16} />}
          >
            Ask about {p.name}
          </MenuItem>
        ))
      )}
    </Popover>
  );
}
