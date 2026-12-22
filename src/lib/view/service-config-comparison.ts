import type { Environment, Revision, Service } from "@/lib/domain/types";

/** Count manifest differences only. Values and secret references never leave this comparison. */
export function serviceConfigComparison(
  projectId: string,
  env: Pick<Environment, "projectId" | "deployedRevisionId"> | undefined,
  service: Pick<Service, "id" | "env">,
  revision: Pick<Revision, "id" | "projectId" | "number" | "manifest"> | undefined,
) {
  if (!env || env.projectId !== projectId) return { kind: "unknown-environment" } as const;
  if (!env.deployedRevisionId) return { kind: "no-revision" } as const;
  if (!revision || revision.id !== env.deployedRevisionId || revision.projectId !== projectId)
    return { kind: "unavailable" } as const;

  const recorded = revision.manifest.services.find(s => s.id === service.id);
  if (!recorded) return { kind: "new-service", number: revision.number } as const;

  const before = new Map(recorded.env.map(e => [e.key, e]));
  const after = new Map(service.env.map(e => [e.key, e]));
  // A malformed snapshot must not appear identical because a duplicate key was lost.
  if (before.size !== recorded.env.length || after.size !== service.env.length)
    return { kind: "unavailable" } as const;

  let added = 0, changed = 0, removed = 0;
  for (const [key, entry] of after) {
    const old = before.get(key);
    if (!old) added++;
    else if (entry.value !== old.value || entry.secretRef !== old.secretRef) changed++;
  }
  for (const key of before.keys()) if (!after.has(key)) removed++;
  return { kind: "compared", number: revision.number, added, changed, removed } as const;
}
