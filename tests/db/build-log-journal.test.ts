/** Build output on the Postgres journal, against a stand-in for PostgREST that keeps the table's primary key. No database is contacted. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BuildLogPosition } from "@/lib/domain/types";
import { appendBuildLogRows, BuildLogMovedError, readBuildLogPosition, type BuildLogRow } from "@/lib/server/deployment-log-journal";

vi.mock("@/lib/db/store", () => ({ isPostgres: () => true }));
interface Row { deployment_id: string; workspace_id: string; seq: number; ts: string; body: { line: string; src?: BuildLogPosition } }
let table: Row[] = [], beforeInsert: (() => void) | undefined, posts = 0;
const never = new AbortController().signal;
const row = (n: number, line = `l${n}`): BuildLogRow => ({ ts: "2026-01-01T00:00:00.000Z", line, stream: "provider",
  src: { build: "p:1", service: "container_service/api", at: 5, skip: n, mask: 0, rows: n, bytes: n, phase: "head" } });
const note = (seq: number): Row => ({ deployment_id: "d", workspace_id: "w", seq, ts: "", body: { line: "note" } });

beforeEach(() => {
  table = []; beforeInsert = undefined; posts = 0;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://database.test.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "local-test-key");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      posts++;
      beforeInsert?.(); beforeInsert = undefined;
      const rows = JSON.parse(String(init.body)) as Row[];
      if (rows.some((r) => table.some((t) => t.deployment_id === r.deployment_id && t.seq === r.seq)))
        return Response.json({ code: "23505", message: 'duplicate key value violates unique constraint "deployment_events_pkey"' }, { status: 409 });
      table.push(...rows);
      return new Response(null, { status: 201 });
    }
    const q = new URL(url).searchParams, is = (k: string, v: string) => !q.get(k) || q.get(k) === `eq.${v}`;
    const hits = table.filter((r) => is("deployment_id", r.deployment_id) && is("workspace_id", r.workspace_id) && is("body->src->>build", r.body.src?.build ?? "")).sort((a, b) => b.seq - a.seq);
    return Response.json(hits.slice(0, Number(q.get("limit"))).map((r) => ({ deployment_id: r.deployment_id, workspace_id: r.workspace_id, seq: r.seq, src: r.body.src ?? null })));
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("build output in deployment_events", () => {
  it("is one insert, numbered after what is there, and read back as the position", async () => {
    table = [note(0), note(1)];
    await appendBuildLogRows("w", "d", undefined, [row(1), row(2)], never);
    expect(posts).toBe(1);
    expect(table.map((r) => r.seq)).toEqual([0, 1, 2, 3]);
    expect(await readBuildLogPosition("w", "d", "p:1", never)).toEqual(row(2).src);
    expect(await readBuildLogPosition("w", "other", "p:1", never)).toBeUndefined();
  });
  it("is numbered again when a deployment note took its number", async () => {
    beforeInsert = () => table.push(note(0));
    await appendBuildLogRows("w", "d", undefined, [row(1), row(2)], never);
    expect(table.map((r) => [r.seq, r.body.line])).toEqual([[0, "note"], [1, "l1"], [2, "l2"]]);
  });
  it("is not written twice when another collector, or a late write of this one, got there first", async () => {
    beforeInsert = () => table.push({ ...note(0), body: { line: "l1", src: row(1).src } });
    await expect(appendBuildLogRows("w", "d", undefined, [row(1), row(2)], never)).rejects.toBeInstanceOf(BuildLogMovedError);
    expect(table).toHaveLength(1);
    await appendBuildLogRows("w", "d", row(1).src, [row(2)], never);
    expect(table.map((r) => r.body.line)).toEqual(["l1", "l2"]);
  });
  it("stops rather than start over from a position it cannot read", async () => {
    table = [{ ...note(0), body: { line: "x", src: { build: "p:1" } as BuildLogPosition } }];
    await expect(readBuildLogPosition("w", "d", "p:1", never)).rejects.toThrow("position could not be read");
  });
});
