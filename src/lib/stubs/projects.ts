/**
 * Projects stubs — slice S1 (01 Projects, 03 New project, 55 walkthrough).
 *
 * The project list, status roll-up and per-card cost are real (`overview/rows.ts`,
 * `project.create`); only the name suggestion has nothing behind it.
 */
import { readStub } from "./define";
import { seeded } from "./example";

export interface SuggestedProjectName {
  name: string;
  /** the `/p/<slug>` the name would get (same rule as `project.create`) */
  slug: string;
}

const WORDS = [
  "Atlas", "Orbit", "Meridian", "Vega", "Halcyon", "Lumen", "Cirrus", "Juniper",
  "Northwind", "Solstice", "Tidewater", "Kestrel", "Aurora", "Basalt", "Cobalt", "Harbor",
] as const;

const slugOf = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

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
    const free = WORDS.filter((w) => !taken.has(slugOf(w)));
    const r = seeded("projects.suggestName", workspaceId, [...taken].sort(), opts.attempt ?? 0);
    const name = free.length > 0 ? r.pick(free) : `${r.pick(WORDS)} ${r.int(2, 99)}`;
    return { name, slug: slugOf(name) };
  }
);

export const projects = { suggestName } as const;
