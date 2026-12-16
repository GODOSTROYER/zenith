/**
 * The Projects home's own client-side rule: which cards a search shows.
 * Kept out of the component so it is testable without rendering anything.
 */
import type { HomeProject } from "@/lib/view/workspace-home-estimate";

/** Case-insensitive match on the project's name or slug; a blank query shows all. */
export function filterProjects<P extends Pick<HomeProject, "name" | "slug">>(projects: readonly P[], query: string): P[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...projects];
  return projects.filter((p) => p.name.toLowerCase().includes(q) || p.slug.toLowerCase().includes(q));
}
