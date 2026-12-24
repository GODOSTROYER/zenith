/**
 * CSV of the audit rows a screen has loaded — lifted from the old project
 * Activity export (that page now redirects to `/workspace/audit?project=`) and
 * widened with the workspace columns (project, environment) and the design's
 * words beside the raw ones.
 */
import type { AuditEvent } from "@/lib/domain/types";
import { csv } from "@/components/screens/download-file";
import type { AuditLookup } from "./audit-lookup";

const COLUMNS = [
  "ts",
  "id",
  "activity",
  "category",
  "project",
  "environment",
  "person",
  "actor_type",
  "action",
  "result",
  "summary",
  "error",
] as const;

export function auditCsv(events: AuditEvent[], lookup: Pick<AuditLookup, "describe" | "place">): string {
  return csv(
    [...COLUMNS],
    events.map((e) => {
      const d = lookup.describe(e);
      const place = lookup.place(e);
      return [
        e.ts,
        e.id,
        d.title,
        d.categoryLabel,
        place.project,
        place.environment,
        d.person,
        e.actor.type,
        e.actionId,
        e.result,
        e.summary,
        e.error,
      ];
    })
  );
}
