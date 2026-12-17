"use client";
import { useShell } from "@/components/shell/shell-context";
import { ShareProjectButton } from "./share-project-sheet";

export interface ShareProjectProps { slug: string; name?: string; compact?: boolean; className?: string }

/** Resolve the real project before rendering the sheet: access actions must never receive a slug as an id. */
export function ShareProject({slug, className}: ShareProjectProps) {
  const { boot } = useShell();
  const project = boot?.projects.find(p=>p.slug===slug);
  return project ? <ShareProjectButton project={project} className={className}/> : null;
}
