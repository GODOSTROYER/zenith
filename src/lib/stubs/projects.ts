/**
 * Projects stubs — slice S1 (01 Projects, 03 New project, 55 walkthrough).
 *
 * The project list, status roll-up and per-card cost are real (`overview/rows.ts`,
 * `project.create`); only the name suggestion has nothing behind it.
 */
import { readStub } from "./define";
import { seeded } from "./example";
import { slugify } from "@/lib/importers/types";

export interface SuggestedProjectName {
  name: string;
  /** the `/p/<slug>` the name would get (same rule as `project.create`) */
  slug: string;
}

const WORDS = [
  "Atlas", "Orbit", "Meridian", "Vega", "Halcyon", "Lumen", "Cirrus", "Juniper",
  "Northwind", "Solstice", "Tidewater", "Kestrel", "Aurora", "Basalt", "Cobalt", "Harbor",
] as const;

/** The server's own rule (`newProject()` → `slugify(name, "project")`), so "taken" means what it will mean there. */
const slugOf = (name: string): string => slugify(name.trim(), "project");

const suggestName = readStub(
  {
    id: "projects.suggestName",
    kind: "read",
    summary:
      "Suggest a short project name that no project in the workspace uses yet (compare slugs against `Bootstrap.projects`); a new suggestion on each attempt. Can be a client-side word list — no server needed.",
    screens: ["03", "55"],
    replaceWith: "client word list beside `project.create` (src/lib/actions/defs/project.ts); slugging in `newProject()`",
    label: "Name ideas are examples — any name works",
  },
  (workspaceId: string, opts: { taken?: string[]; attempt?: number } = {}): SuggestedProjectName => {
    const taken = new Set((opts.taken ?? []).map(slugOf));
    const attempt = Math.max(0, Math.floor(opts.attempt ?? 0));
    const free = WORDS.filter((w) => !taken.has(slugOf(w)));
    // The seed leaves `attempt` out on purpose: it picks where the walk starts,
    // and each attempt then steps to the next free word, so two clicks in a row
    // never offer the same name while more than one is free.
    const r = seeded("projects.suggestName", workspaceId, [...taken].sort());
    if (free.length > 0) {
      const name = free[(r.int(0, free.length - 1) + attempt) % free.length];
      return { name, slug: slugOf(name) };
    }
    // Every word is used: number them ("Vega 2"…), and return the attempt-th
    // numbered name that is still free, so attempts stay distinct.
    const base = r.int(0, WORDS.length - 1);
    for (let i = 0, found = 0; ; i++) {
      const name = `${WORDS[(base + i) % WORDS.length]} ${2 + Math.floor(i / WORDS.length)}`;
      if (taken.has(slugOf(name))) continue;
      if (found++ === attempt) return { name, slug: slugOf(name) };
    }
  }
);

export const projects = { suggestName } as const;
