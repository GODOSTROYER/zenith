import type { Changeset, Service } from "@/lib/domain/types";

/** Only summaries of the selected project. Never invent GitHub, a target, or checks. */
export function sourceSummary(service: Service | undefined): string {
  switch (service?.source.type) {
    case "git": return "Git repository";
    case "image": return "Container image";
    case "blueprint": return "Blueprint";
    default: return "No service source";
  }
}

export function draftSummary(changeset: Changeset | undefined): string {
  if (!changeset) return "Changes unavailable";
  const [first, ...rest] = changeset.items;
  if (!first) return "No changes";
  const verb = { create: "Add", update: "Update", delete: "Remove" }[first.op];
  return verb + " " + first.nodeName + (rest.length ? " (+" + rest.length + ")" : "");
}

export function validationSummary(errors: number): string {
  return errors === 0 ? "No validation errors" : errors + (errors === 1 ? " validation error" : " validation errors");
}
