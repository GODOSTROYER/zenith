/**
 * The change feed across writers: a write that one snapshot flushes reaches a
 * listener that subscribed under a *different* snapshot.
 *
 * On the file store there is one graph per process and the emitter is the
 * feed, so this is the familiar in-process case. On Postgres it is the case
 * the project stream depends on (tests/api/project-stream-postgres.test.ts):
 * the listener's workspaces are polled from `workspace_versions`, and the
 * event must arrive from that poll — not only from the writer's own in-process
 * `announce()`, which another instance never hears. The assertions below are
 * therefore taken *after* the writer's flush has landed, so an `announce()`
 * fired at `save()` time does not count.
 *
 * Two ways the Postgres feed used to go deaf are pinned on purpose:
 *
 *  - the poller is one interval per process, started by the *first* listener,
 *    and it used to watch only that listener's snapshot's workspaces — here the
 *    first listener is a stream for nobody, so a later listener's workspace was
 *    never polled at all;
 *  - two writers that loaded the same feed version both write `version + 1`,
 *    and a poller comparing versions alone never saw the second.
 *
 * The Postgres row runs only on the PostgREST lane (`ZENITH_CONTRACT_POSTGRES=1`,
 * see ./factories.ts and the `product-store-postgrest` CI job).
 */
import { afterAll, describe, expect, it } from "vitest";
import type { Manifest, Member, Project, Workspace } from "@/lib/domain/types";
import type { Store, StoreChange } from "@/lib/db/types";
import { CONTRACT_PREFIX, cleanupPostgresContract, contractStores } from "./_shared";

const WS = `${CONTRACT_PREFIX}-feed-ws`;
const USER = `${CONTRACT_PREFIX}-feed-user`;
const PROJ = `${CONTRACT_PREFIX}-feed-proj`;
const PROJ2 = `${CONTRACT_PREFIX}-feed-proj-2`;

const manifest = (serviceName: string): Manifest => ({
  version: 1,
  services: [
    {
      id: "svc-1",
      name: serviceName,
      kind: "web",
      source: { type: "image", image: "nginx:1.27" },
      size: "small",
      replicas: 1,
      port: 80,
      env: [],
      ownership: "managed",
    },
  ],
  resources: [],
  routes: [],
  bindings: [],
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(pred: () => boolean, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (pred()) return true;
    await sleep(50);
  }
  return pred();
}

const flushed = async (store: Store) => {
  store.flush();
  await (store as { flushAsync?: () => Promise<boolean> }).flushAsync?.();
};

afterAll(cleanupPostgresContract);

describe.each(contractStores)("change feed — $name", ({ name, store }) => {
  it("a write from another snapshot reaches a listener within a few seconds", async () => {
    // Seed the workspace, a member the other writers load as, and two projects.
    const d = store.db();
    d.workspaces.push({ id: WS, name: "Feed", slug: `${WS}`, createdAt: "2026-01-01T00:00:00Z" } as Workspace);
    d.members.push({ id: USER, workspaceId: WS, email: `${USER}@contract.invalid`, role: "admin", name: "Feed" } as Member);
    d.projects.push({
      id: PROJ,
      workspaceId: WS,
      name: "feed",
      slug: "feed",
      workingManifest: manifest("api"),
      createdAt: "2026-01-01T00:00:00Z",
      origin: { type: "blank" },
    } as Project);
    d.projects.push({ ...d.projects.find((p) => p.id === PROJ)!, id: PROJ2, slug: "feed-2", name: "feed-2" } as Project);
    store.save();
    await flushed(store);

    const seen: StoreChange[] = [];
    let offFirst = () => {};
    if (name === "PostgresStore") {
      const pg = await import("@/lib/db/postgres-store");
      const { runWithSnapshot } = await import("@/lib/db/request-snapshot");
      // The first listener in the process, and it watches nobody's workspace.
      offFirst = runWithSnapshot(pg.detachedSnapshot(), () => store.onChange(() => undefined));
    }
    const off = store.onChange((c) => seen.push(c));
    try {
      if (name === "PostgresStore") {
        const pg = await import("@/lib/db/postgres-store");
        const { runWithSnapshot } = await import("@/lib/db/request-snapshot");
        const who = { id: USER, email: `${USER}@contract.invalid` };
        // Two more writers, each with its own snapshot as another request (or
        // instance) has — loaded together, so they hold the same feed version.
        const [one, two] = await Promise.all([
          pg.loadSnapshot(pg.pgClient(), who),
          pg.loadSnapshot(pg.pgClient(), who),
        ]);
        const write = (snap: unknown, id: string, service: string) =>
          runWithSnapshot(snap, async () => {
            store.db().projects.find((p) => p.id === id)!.workingManifest = manifest(service);
            store.save(id);
            await pg.flushPostgres();
          });

        // Let the poller take its first look, so what follows is movement and
        // not a first sighting.
        await sleep(2_500);
        seen.length = 0;

        await write(one, PROJ, "renamed");
        // `save()` announced in-process; that is not the path under test.
        seen.length = 0;
        expect(await waitFor(() => seen.some((c) => store.changed(c, PROJ)), 6_000)).toBe(true);

        // The second writer bumps the feed to the version the first one wrote.
        await write(two, PROJ2, "renamed-2");
        seen.length = 0;
        expect(await waitFor(() => seen.some((c) => c.projectIds.includes(PROJ2)), 6_000)).toBe(true);

        // And a fresh load — what the stream does on that event — sees both.
        const fresh = await pg.loadSnapshot(pg.pgClient(), who);
        const service = (id: string) => fresh.data.projects.find((p) => p.id === id)?.workingManifest.services[0].name;
        expect([service(PROJ), service(PROJ2)]).toEqual(["renamed", "renamed-2"]);
      } else {
        // One graph per process: the writer is this store, and the emitter is the feed.
        store.db().projects.find((p) => p.id === PROJ)!.workingManifest = manifest("renamed");
        store.save(PROJ);
        await flushed(store);
        expect(seen.some((c) => store.changed(c, PROJ))).toBe(true);
      }
    } finally {
      off();
      offFirst();
    }
  }, 30_000);
});
