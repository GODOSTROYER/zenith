/**
 * The ticker's idle cadence: on the Postgres authority an empty queue is asked
 * about every `JOB_IDLE_MS`, not every 250 ms, and a job this process admits is
 * looked for at once. The SQLite authority is a local file and never slows down.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ kind: "postgres", looks: 0, queued: [] as { id: string; appId: string }[], broken: false, hang: false }));

vi.mock("@/lib/hosted/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/hosted/config")>()),
  hostedStoreKind: () => store.kind,
}));
vi.mock("@/lib/hosted/authority", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/hosted/authority")>()),
  authorityOpen: () => true,
  authority: () => ({
    tx: async (fn: (repos: unknown) => unknown) => fn({ jobs: { setPhaseData: async () => true } }),
    repos: {
      jobs: {
        reclaimExpired: async () => 0,
        queued: async () => {
          store.looks++;
          if (store.hang) return new Promise(() => {});
          if (store.broken) throw new Error("unreachable");
          return store.queued;
        },
      },
    },
  }),
}));
// No slot is ever free, so a queued job stays queued and nothing runs.
vi.mock("@/lib/hosted/release/build-slot", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/hosted/release/build-slot")>()),
  buildSlot: async () => ({ ok: false }),
}));

const runner = await import("@/lib/hosted/release/runner");
const { seedPhaseData, JOB_WAKE_MS } = await import("@/lib/hosted/release/shared");

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(store, { kind: "postgres", looks: 0, queued: [], broken: false, hang: false });
  delete (globalThis as { __zenithJobAwakeUntil?: number }).__zenithJobAwakeUntil;
});
afterEach(() => {
  runner.stopHostedJobRunner();
  vi.useRealTimers();
});

const run = async (ms: number): Promise<number> => {
  const before = store.looks;
  await vi.advanceTimersByTimeAsync(ms);
  return store.looks - before;
};

describe("the idle ticker", () => {
  it("looks at an empty Postgres queue about every JOB_IDLE_MS", async () => {
    runner.startHostedJobRunner();
    expect(await run(60_000)).toBeLessThanOrEqual(5);
    expect(store.looks).toBeGreaterThanOrEqual(3);
  });

  it("keeps the full cadence while anything is queued", async () => {
    store.queued = [{ id: "job-1", appId: "app-1" }];
    runner.startHostedJobRunner();
    expect(await run(10_000)).toBe(10_000 / runner.JOB_TICK_MS);
  });

  it("looks at once when this process admits a job, then goes quiet again", async () => {
    runner.startHostedJobRunner();
    await run(1_000);
    await seedPhaseData("job-1", {});
    expect(await run(runner.JOB_TICK_MS)).toBe(1);
    await run(JOB_WAKE_MS);
    expect(await run(10_000)).toBe(0);
  });

  it("does not hammer an unreachable store", async () => {
    store.broken = true;
    runner.startHostedJobRunner();
    expect(await run(10_000)).toBe(1);
  });

  it("recovers from a look that never answers, without stacking more on it", async () => {
    store.hang = true;
    runner.startHostedJobRunner();
    expect(await run(10_000)).toBe(1);
    store.hang = false;
    expect(await run(10_000)).toBeGreaterThanOrEqual(1);
  });

  it("never slows down on the SQLite authority", async () => {
    store.kind = "sqlite";
    runner.startHostedJobRunner();
    expect(await run(10_000)).toBe(10_000 / runner.JOB_TICK_MS);
  });
});
