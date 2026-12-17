/**
 * 03 New project — what the name field shows before `project.create` runs.
 *
 * Pure, browser-safe. The slug rule is the server's own (`slugify` from
 * `importers/types`, which `newProject()` in `actions/defs/project.ts` uses),
 * so the "/p/<slug>" preview is the URL the project will actually get.
 */
import { slugify } from "@/lib/importers/types";

/** No limit on the server; this keeps names readable in the top bar and on cards. */
export const PROJECT_NAME_MAX = 60;

/** The slug `project.create` derives from a name (before de-duplication). */
export function projectSlugPreview(name: string): string {
  return slugify(name.trim(), "project");
}

const NAME_IDEAS = [
  "Atlas", "Orbit", "Meridian", "Vega", "Halcyon", "Lumen", "Cirrus", "Juniper",
  "Northwind", "Solstice", "Tidewater", "Kestrel", "Aurora", "Basalt", "Cobalt", "Harbor",
] as const;

/** Clients generate suggestions locally against this workspace's real slugs.
 * Cycling keeps successive choices distinct, even when every bare word is taken.
 * Creation still deduplicates on the server if someone claims a slug meanwhile.
 */
export function suggestProjectName(workspaceId: string, slugs: readonly string[], attempt = 0): { name: string; slug: string } {
  const used = new Set(slugs.map(projectSlugPreview));
  let hash = 0;
  for (const cp of workspaceId) hash = (Math.imul(hash, 31) + cp.charCodeAt(0)) >>> 0;
  const tryIndex = Number.isSafeInteger(attempt) && attempt >= 0 ? attempt % 256 : 0;
  for (let i = 0, found = 0; ; i++) {
    const word = NAME_IDEAS[(i + hash % NAME_IDEAS.length) % NAME_IDEAS.length];
    const round = Math.floor(i / NAME_IDEAS.length);
    const name = round ? `${word} ${round + 1}` : word;
    const slug = projectSlugPreview(name);
    if (!used.has(slug) && found++ === tryIndex) return { name, slug };
  }
}

export interface ExistingProject {
  name: string;
  slug: string;
}

export type ProjectNameCheck =
  | { ok: true; slug: string }
  | { ok: false; reason: "empty"; message: string }
  | { ok: false; reason: "too_long" | "taken"; message: string; slug: string };

/**
 * Is this name ready to create? `taken` compares slugs, because that is the
 * collision that matters: the server would quietly hand out "/p/atlas-2"
 * instead, and the person would not get the URL the preview promised.
 */
export function checkProjectName(raw: string, existing: readonly ExistingProject[] = []): ProjectNameCheck {
  const name = raw.trim();
  if (!name) return { ok: false, reason: "empty", message: "Enter a project name." };
  const slug = projectSlugPreview(name);
  if (name.length > PROJECT_NAME_MAX) {
    return {
      ok: false,
      reason: "too_long",
      slug,
      message: `Keep the name to ${PROJECT_NAME_MAX} characters or fewer (${name.length} now).`,
    };
  }
  const clash = existing.find((p) => p.slug === slug);
  if (clash) {
    return {
      ok: false,
      reason: "taken",
      slug,
      message: `“${clash.name}” already uses /p/${slug}. Choose a different name.`,
    };
  }
  return { ok: true, slug };
}
