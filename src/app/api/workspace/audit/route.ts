/**
 * Audit feed for the whole active workspace, newest first (44 Audit log).
 *
 * A read-only clone of `GET /api/projects/[id]/audit`: same paging, same
 * filters, same `{ events, nextCursor, total, totalIsExact }` shape, both
 * stores — but scoped by the caller's workspace (`requireWorkspace()`), so an
 * event recorded in another workspace can never appear. Viewer-readable, like
 * the project trail.
 *
 *   ?limit=50            1..500 (default 50)
 *   ?cursor=<opaque>     `nextCursor` from the previous page (older entries)
 *   ?project=<id|slug>   only that project — resolved inside this workspace;
 *                        another workspace's project is a 404, like a missing one
 *   ?env=<id>            only that environment (must belong to this workspace,
 *                        and to ?project= when both are given)
 *   ?from=<ISO|date>     inclusive lower bound (a bare date = 00:00 UTC)
 *   ?to=<ISO|date>       inclusive upper bound (a bare date = the whole UTC day)
 *   ?actor=user|navigator|system
 *   ?action=deploy.      exact action id, or a prefix ending in "."
 *   ?result=ok|error|denied
 *   ?q=<text>            free text over summary, person, action id and title.
 *                        The store cannot search text, so the route reads pages
 *                        that match the other filters and keeps those that
 *                        contain the text — in steps of 100 rows, at most
 *                        2000 rows per request. A page may therefore hold fewer
 *                        than `limit` events while `nextCursor` is still set
 *                        ("keep looking"), or up to 99 more than `limit` (every
 *                        match of a step read is kept, so nothing is skipped). With ?q,
 *                        `total` counts the matches returned so far and
 *                        `totalIsExact` is true only when the whole log was read.
 *   ?id=<eventId>        one event (the detail page). There is no get-by-id in
 *                        the store, so this scans newest-first through this
 *                        workspace's events (narrow it with ?from/&to= when the
 *                        timestamp is known), at most 10,000 rows; 404
 *                        when it is not found inside that window.
 */
import { countAudit, db, isPostgres, q, readAuditPage } from "@/lib/db/store";
import { countAuditAsync, readAuditPageAsync } from "@/lib/db/pg/audit";
import type { AuditFilter } from "@/lib/db/types";
import type { AuditEvent } from "@/lib/domain/types";
import { ApiError, intParam, notFound, requireWorkspace, route, scopedProject } from "@/lib/server/context";
import { auditMatchesText } from "@/lib/view/team-access-audit";

export const dynamic = "force-dynamic";

const ACTOR_TYPES = ["user", "navigator", "system"] as const;
const RESULTS = ["ok", "error", "denied"] as const;
/** rows matching the store filters that one `?q=` request may read */
const Q_SCAN_ROWS = 2000;
/** store rows read per step of a `?q=` scan */
const Q_CHUNK = 100;
/** rows one `?id=` request may read before giving up */
const ID_SCAN_ROWS = 10_000;
/** store reads per request — a page can come back empty when other workspaces fill the log */
const MAX_READS = 40;

function oneOf<T extends string>(raw: string | null, allowed: readonly T[], param: string): T | undefined {
  if (raw === null || raw === "" || raw === "all") return undefined;
  if (!(allowed as readonly string[]).includes(raw))
    throw new ApiError(`Unknown ${param} filter "${raw}".`, 400, {
      fix: `Use one of: ${allowed.join(", ")} — or drop the parameter for everything.`,
    });
  return raw as T;
}

function isoBound(raw: string | null, param: string, endOfDay: boolean): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  const full = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? `${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`
    : value;
  const at = new Date(full);
  if (Number.isNaN(at.getTime()))
    throw new ApiError(`"${value}" is not a date Zenith can read for ?${param}.`, 400, {
      fix: "Use an ISO timestamp like 2026-09-02T14:00:00Z, or a plain date like 2026-09-02.",
    });
  return at.toISOString();
}

type Signal = { signal: AbortSignal };
const readPage = async (filter: AuditFilter, opts: Signal) =>
  isPostgres() ? await readAuditPageAsync(filter, opts) : readAuditPage(filter);
const count = async (filter: AuditFilter, opts: Signal) =>
  isPostgres() ? await countAuditAsync(filter, opts) : countAudit(filter);

export const GET = route({ workspaceRole: "viewer" }, async (req) => {
  const workspace = requireWorkspace();
  const sp = req.nextUrl.searchParams;
  const opts = { signal: req.signal };

  const projectParam = sp.get("project")?.trim() || undefined;
  const project = projectParam ? scopedProject(projectParam) : undefined;

  const envId = sp.get("env")?.trim() || undefined;
  if (envId) {
    const env = q.environment(envId);
    const owner = env ? db().projects.find((p) => p.id === env.projectId) : undefined;
    // Same refusal for a foreign id and a made-up one: no existence oracle.
    if (!env || owner?.workspaceId !== workspace.id || (project && env.projectId !== project.id))
      throw new ApiError(`Unknown environment "${envId}" for this ${project ? "project" : "workspace"}.`, 400, {
        fix: "Use an environment id from this workspace, or drop ?env= to see every environment.",
      });
  }

  const from = isoBound(sp.get("from"), "from", false);
  const to = isoBound(sp.get("to"), "to", true);
  if (from && to && from > to)
    throw new ApiError("The ?from date is after the ?to date, so nothing can match.", 400, {
      fix: "Swap them, or drop one to leave that end of the range open.",
    });

  const filter: AuditFilter = {
    workspaceId: workspace.id,
    projectId: project?.id,
    environmentId: envId,
    from,
    to,
    actorType: oneOf<AuditEvent["actor"]["type"]>(sp.get("actor"), ACTOR_TYPES, "actor"),
    result: oneOf<AuditEvent["result"]>(sp.get("result"), RESULTS, "result"),
    actionId: sp.get("action")?.trim() || undefined,
  };
  const text = sp.get("q")?.trim();

  /* ---------------------------- one event by id --------------------------- */
  const eventId = sp.get("id")?.trim();
  if (eventId) {
    let cursor: string | undefined;
    let scanned = 0;
    let reads = 0;
    do {
      reads++;
      const page = await readPage({ ...filter, limit: 500, cursor }, opts);
      const hit = page.events.find((e) => e.id === eventId && (!text || auditMatchesText(e, text)));
      if (hit) return { events: [hit], total: 1, totalIsExact: true };
      scanned += page.events.length;
      cursor = page.nextCursor;
    } while (cursor && scanned < ID_SCAN_ROWS && reads < MAX_READS);
    throw notFound(
      `Audit event "${eventId}"`,
      cursor
        ? "Only the most recent part of the log was searched. Open the event from the Audit log instead."
        : "Open the event from the Audit log of the workspace that recorded it."
    );
  }

  const limit = Math.min(Math.max(intParam(req, "limit", 50), 1), 500);
  const startCursor = sp.get("cursor") ?? undefined;

  /* ------------------------------ free text ------------------------------- */
  if (text) {
    const events: AuditEvent[] = [];
    let cursor = startCursor;
    let scanned = 0;
    let reachedEnd = false;
    let reads = 0;
    while (events.length < limit && scanned < Q_SCAN_ROWS && reads++ < MAX_READS) {
      // Every matching row of a page read is kept — the store's cursor is
      // page-granular, so dropping one would skip it for good. A page can
      // therefore run up to Q_CHUNK - 1 rows past `limit`.
      const page = await readPage({ ...filter, limit: Q_CHUNK, cursor }, opts);
      scanned += page.events.length;
      for (const e of page.events) if (auditMatchesText(e, text)) events.push(e);
      cursor = page.nextCursor;
      if (!cursor) {
        reachedEnd = true;
        break;
      }
    }
    return {
      events,
      nextCursor: reachedEnd ? undefined : cursor,
      total: events.length,
      totalIsExact: reachedEnd && !startCursor,
    };
  }

  const page = await readPage({ ...filter, limit, cursor: startCursor }, opts);
  const counted = await count(filter, opts);
  return {
    events: page.events,
    nextCursor: page.nextCursor,
    total: counted.total,
    /** false when the log is longer than the count budget — `total` is a floor */
    totalIsExact: counted.exact,
  };
});
