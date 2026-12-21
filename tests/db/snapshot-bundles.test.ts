/**
 * Next.js evaluates `request-snapshot` once for the API bundle and once for the
 * page bundle, while the store itself is shared on `globalThis`. A snapshot put
 * in scope by one bundle has to be visible to a store the other one created.
 */
import { expect, it, vi } from "vitest";

it("shares the request snapshot between separately bundled copies of the module", async () => {
  const api = await import("@/lib/db/request-snapshot");
  vi.resetModules();
  const page = await import("@/lib/db/request-snapshot");
  expect(page.runWithSnapshot).not.toBe(api.runWithSnapshot);

  const snapshot = { rows: 1 };
  await page.runWithSnapshot(snapshot, async () => {
    await Promise.resolve();
    expect(api.requestSnapshot()).toBe(snapshot);
    expect(api.outsideSnapshot(() => page.requestSnapshot())).toBeUndefined();
  });
  expect(api.requestSnapshot()).toBeUndefined();
});
