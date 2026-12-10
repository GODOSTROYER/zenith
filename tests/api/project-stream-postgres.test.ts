/**
 * The streaming project payload on `ZENITH_STORE=postgres`.
 *
 * The integration E2E (docs/fixes/2026-12-09/integration-e2e/results.md, step 7)
 * found the stream connected, sent its first payload, and then said nothing
 * however the project moved: the route read `q.project()` out of the snapshot
 * `route()` loaded at connect, and a mutation made by any other request writes
 * *that* request's snapshot, never this one. The change event woke the stream,
 * the stale snapshot produced the same hash, and the dedup swallowed it — while
 * the shell had turned its polling fallback off because the stream was "live".
 *
 * Two writers are pinned here, because they reach the stream by different
 * paths:
 *
 *  1. **another request in this process** — the in-process `announce()` wakes
 *     the stream at once; the stream has to *reload* to see the write;
 *  2. **another instance** — nothing in this process hears it; the
 *     `workspace_versions` feed poll has to, and it has to be watching this
 *     stream's workspace whatever request started the poller.
 *
 * The client is mocked at the supabase-js seam with a fake that *keeps* what
 * the flush writes (through `zenith_product_flush`) and honours `.in()`, so a
 * fresh load really does read the other request's row. The real-PostgREST lane
 * for the same feed is the contract case "a write from another snapshot reaches
 * a listener" in tests/db/contract/store-contract.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Manifest } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";
import { productFlushRpc } from "../_support/product-flush-rpc";

tempDataDir("zenith-stream-pg-", { fast: true });
process.env.ZENITH_STORE = "postgres";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://project.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "service-role-test-key";

/** Rows the fake project holds, keyed by table. */
const TABLES: Record<string, Record<string, unknown>[]> = {};

const keyMatches = (row: Record<string, unknown>, key: Record<string, unknown>) =>
  Object.entries(key).every(([k, v]) => String(row[k]) === String(v));

/** A PostgREST-shaped read builder that honours `.in()` and `.eq()`. */
function reader(table: string) {
  let rows = TABLES[table] ?? [];
  const self: Record<string, unknown> = {};
  for (const name of ["select", "or", "like", "order", "limit", "not", "is"]) self[name] = () => self;
  self.in = (column: string, values: string[]) => {
    rows = rows.filter((r) => values.map(String).includes(String(r[column])));
    return self;
  };
  self.eq = (column: string, value: unknown) => {
    rows = rows.filter((r) => String(r[column]) === String(value));
    return self;
  };
  self.maybeSingle = () => Promise.resolve({ data: rows[0] ?? null, error: null });
  self.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve(resolve({ data: rows.map((r) => ({ ...r })), error: null, count: rows.length }));
  return self;
}

const done = { data: null, error: null };
const settled = (v: unknown = done) => ({ then: (r: (x: unknown) => unknown) => Promise.resolve(r(v)) });

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: async (fn: string, args?: Record<string, unknown>) =>
      productFlushRpc(() => undefined, () => false, (writes, deletes) => {
        for (const w of writes) {
          const rows = (TABLES[w.table] ??= []);
          const at = rows.findIndex((r) => keyMatches(r, w.key));
          if (at >= 0) rows[at] = { ...rows[at], ...w.row };
          else rows.push({ ...w.key, ...w.row });
        }
        for (const d of deletes) {
          const rows = TABLES[d.table] ?? [];
          TABLES[d.table] = rows.filter((r) => !keyMatches(r, d.key));
        }
      })(fn, args as never),
    from(table: string) {
      return {
        select: () => reader(table),
        upsert: (input: Record<string, unknown> | Record<string, unknown>[]) => {
          const rows = (TABLES[table] ??= []);
          for (const row of Array.isArray(input) ? input : [input]) {
            const key = table === "workspace_versions" ? "workspace_id" : "id";
            const at = rows.findIndex((r) => r[key] === row[key]);
            if (at >= 0) rows[at] = { ...rows[at], ...row };
            else rows.push({ ...row });
          }
          return settled();
        },
        update: () => {
          const chain: Record<string, unknown> = { ...settled(), eq: () => chain, select: () => chain };
          return chain;
        },
        insert: () => settled(),
        delete: () => {
          const chain: Record<string, unknown> = { ...settled(), eq: () => chain, in: () => chain };
          return chain;
        },
      };
    },
  }),
}));

// Auth off, no session: the local demo, one user in every workspace.
vi.mock("@/lib/supabase/env", async (original) => ({
  ...(await original<typeof import("@/lib/supabase/env")>()),
  isSupabaseConfigured: () => false,
}));
vi.mock("@/lib/supabase/route", async (original) => ({
  ...(await original<typeof import("@/lib/supabase/route")>()),
  sessionUserFromRequest: async () => null,
}));

const { route } = await import("@/lib/server/request");
const { db, save } = await import("@/lib/db/store");
const pg = await import("@/lib/db/postgres-store");
const { GET: streamGet } = await import("@/app/api/projects/[id]/stream/route");

const manifest = (serviceName: string): Manifest => ({
  version: 1,
  services: [
    {
      id: "svc-api",
      name: serviceName,
      kind: "web",
      source: { type: "image", image: "nginx" },
      size: "small",
      replicas: 1,
      port: 3000,
      env: [],
      ownership: "managed",
    },
  ],
  resources: [],
  routes: [],
  bindings: [],
});

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

/** A mutating request, through the real `route()`: its own snapshot, its own flush. */
const mutate = async (body: () => void): Promise<void> => {
  const res = await (route(async () => (body(), { ok: true })) as Handler)(
    new NextRequest("http://zenith.test/api/test", { method: "POST" }),
    { params: Promise.resolve({}) }
  );
  expect(res.status).toBe(200);
};

const timeout = <T>(p: Promise<T>, ms: number, what: string): Promise<T> =>
  Promise.race([
    p,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`timed out waiting for ${what}`)), ms)),
  ]);

interface Frame {
  event?: string;
  id?: string;
  data?: Record<string, unknown>;
}

function frames(res: Response) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const next = async (what: string, ms = 6000): Promise<Frame> => {
    for (;;) {
      const cut = buffer.indexOf("\n\n");
      if (cut >= 0) {
        const raw = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        if (raw.startsWith(":")) continue;
        const frame: Frame = {};
        for (const line of raw.split("\n")) {
          if (line.startsWith("event: ")) frame.event = line.slice(7);
          else if (line.startsWith("id: ")) frame.id = line.slice(4);
          else if (line.startsWith("data: ")) frame.data = JSON.parse(line.slice(6));
        }
        return frame;
      }
      const { value, done: ended } = await timeout(reader.read(), ms, what);
      if (ended) throw new Error(`stream ended while waiting for ${what}`);
      buffer += decoder.decode(value, { stream: true });
    }
  };
  return { next, cancel: () => void reader.cancel() };
}

let open: ReturnType<typeof frames> | undefined;

const serviceName = (frame: Frame): string =>
  (frame.data as { project: { workingManifest: Manifest } }).project.workingManifest.services[0].name;

beforeEach(async () => {
  for (const key of Object.keys(TABLES)) delete TABLES[key];
  TABLES.workspaces = [
    { id: "ws-1", workspace_id: "ws-1", slug: "acme", name: "Acme", created_at: "2026-01-01T00:00:00.000Z", data: {}, version: 1 },
  ];
  TABLES.members = [
    { id: "local", workspace_id: "ws-1", email: "local@zenith.dev", role: "admin", data: { name: "Local" }, version: 1 },
  ];
  TABLES.workspace_versions = [
    { workspace_id: "ws-1", version: 1, touched_projects: [], updated_at: "2026-01-01T00:00:00.000Z" },
  ];
  pg.clearProcessSnapshot();
  pg.resetPgClient();
  // The project is created the way the app creates one — through a request
  // and its flush — so its row has exactly the shape the store reads back.
  await mutate(() => {
    db().projects.push({
      id: "p1",
      workspaceId: "ws-1",
      name: "atlas",
      slug: "atlas",
      workingManifest: manifest("api"),
      createdAt: "2026-01-01T00:00:00.000Z",
      origin: { type: "blank" },
    } as never);
    save("p1");
  });
  expect(TABLES.projects?.map((r) => r.id)).toEqual(["p1"]);
});

afterEach(() => {
  open?.cancel();
  open = undefined;
});

const connect = async () => {
  const res = await streamGet(new NextRequest("http://zenith.test/api/projects/atlas/stream"), {
    params: Promise.resolve({ id: "atlas" }),
  });
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  open = frames(res);
  const first = await open.next("the payload on connect");
  expect(first.event).toBe("project");
  expect(serviceName(first)).toBe("api");
  return { open, first };
};

describe("GET /api/projects/:id/stream on the Postgres store", () => {
  it("pushes a mutation another request made in this process", async () => {
    const { open, first } = await connect();

    await mutate(() => {
      db().projects.find((p) => p.id === "p1")!.workingManifest = manifest("renamed");
      save("p1");
    });

    const second = await open.next("the payload after another request's write", 5000);
    expect(second.event).toBe("project");
    expect(serviceName(second)).toBe("renamed");
    expect(second.data!.etag).not.toBe(first.data!.etag);
  });

  it("pushes a write another instance made, through the workspace feed", async () => {
    const { open } = await connect();

    // Another instance: the row and the feed move in the database, and nothing
    // in this process announces it.
    const row = TABLES.projects.find((r) => r.id === "p1")!;
    const data = row.data as { workingManifest: Manifest };
    row.data = { ...data, workingManifest: manifest("elsewhere") };
    row.version = Number(row.version) + 1;
    const feed = TABLES.workspace_versions.find((r) => r.workspace_id === "ws-1")!;
    // Deliberately the *same* version number another writer may already have
    // used (bumpFeed counts from its own load): only updated_at moves.
    feed.touched_projects = ["p1"];
    feed.updated_at = new Date().toISOString();

    const second = await open.next("the payload after another instance's write", 6000);
    expect(serviceName(second)).toBe("elsewhere");
  });
});
