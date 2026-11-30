import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ reads: 0, ageMs: 30_000, db: {} as object }));
vi.mock("@/lib/controlplane/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/controlplane/db")>();
  return {
    ...actual,
    platformDb: async () => state.db,
    repos: {
      ...actual.repos,
      scheduledJobs: {
        ...actual.repos.scheduledJobs,
        getScheduledJob: async () => {
          state.reads++;
          return { lastSuccessSource: "temporal", lastSuccessAgeMs: state.ageMs };
        },
        recordSkip: async () => undefined,
      },
    },
  };
});
const { FALLBACK_DEFER_MS, runFallbackJob } = await import("@/lib/platform/critical-jobs");
const call = () => runFallbackJob("engine", async () => ({ value: { ran: true } }), { ran: false }, { remember: true });

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(state, { reads: 0, ageMs: 30_000, db: {} });
});
afterEach(() => void vi.useRealTimers());

it("does not ask again while the durable success it read is still current", async () => {
  expect(await call()).toEqual({ ran: false, deferred: "durable_current" });
  vi.advanceTimersByTime(FALLBACK_DEFER_MS - state.ageMs - 1);
  expect(await call()).toEqual({ ran: false, deferred: "durable_current" });
  expect(state.reads).toBe(1);
});

it("asks again the moment it could have gone stale", async () => {
  await call();
  vi.advanceTimersByTime(FALLBACK_DEFER_MS - state.ageMs);
  await call();
  expect(state.reads).toBe(2);
});

it("asks every time for a caller that did not opt in", async () => {
  for (let i = 0; i < 2; i++) await runFallbackJob("engine", async () => ({ value: { ran: true } }), { ran: false });
  expect(state.reads).toBe(2);
});

it("remembers nothing across stores", async () => {
  await call();
  state.db = {};
  await call();
  expect(state.reads).toBe(2);
});
