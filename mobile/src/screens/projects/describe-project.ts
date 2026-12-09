import { plural, titleCase } from "@/lib/format";
import type { Blueprint, Manifest, Project } from "@/lib/types";

const IMPORT_SOURCE: Record<Extract<Project["origin"], { type: "import" }>["source"], string> = {
  compose: "a Compose file",
  dockerfile: "a Dockerfile",
  git: "a Git repository",
  terraform: "Terraform",
};

/** Where a project came from, in words: "SaaS standard blueprint", "Imported from Terraform", "Started blank". */
export function originLabel(project: Project, blueprints: Blueprint[] | undefined): string {
  const { origin } = project;
  if (origin.type === "blueprint") {
    // The blueprint list is optional context: without it the id still reads well enough.
    const name = blueprints?.find((b) => b.id === origin.blueprint)?.name ?? titleCase(origin.blueprint);
    return `${name} blueprint`;
  }
  if (origin.type === "import") return `Imported from ${IMPORT_SOURCE[origin.source]}`;
  return "Started blank";
}

/** "3 services · 2 resources" — what the working manifest defines. */
export function manifestCounts(manifest: Manifest): string {
  return `${plural(manifest.services.length, "service")} · ${plural(manifest.resources.length, "resource")}`;
}
