/**
 * The old project routes the redesign replaced and that now redirect (PLAN
 * §3a, D16): Navigator → the canvas's Gimbal panel, Activity → the workspace
 * audit log filtered to the project. The pages call `redirect()` on the
 * server; here `redirect` throws like Next's does, so the target is asserted.
 */
import { describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
}));
vi.mock("next/navigation", () => ({ redirect: nav.redirect }));

import NavigatorPage from "@/app/(product)/p/[slug]/navigator/page";
import ActivityPage from "@/app/(product)/p/[slug]/activity/page";
import { activityRedirect, navigatorRedirect } from "@/components/shell/legacy-redirects";

const params = (slug: string) => Promise.resolve({ slug });
const search = (q: Record<string, string | string[]>) => Promise.resolve(q);

describe("/p/<slug>/navigator", () => {
  it("opens the Gimbal panel on the canvas", async () => {
    await expect(NavigatorPage({ params: params("atlas") })).rejects.toThrow("redirect:/p/atlas?panel=gimbal");
  });

  it("keeps the environment, first, as project links write it", async () => {
    await expect(NavigatorPage({ params: params("atlas"), searchParams: search({ env: "staging" }) })).rejects.toThrow(
      "redirect:/p/atlas?env=staging&panel=gimbal"
    );
  });

  it("carries a prefilled question to the panel's ask, from ask or the older goal", async () => {
    await expect(
      NavigatorPage({ params: params("atlas"), searchParams: search({ env: "staging", goal: "Why did api stop?" }) })
    ).rejects.toThrow("redirect:/p/atlas?env=staging&panel=gimbal&ask=Why+did+api+stop%3F");
    expect(navigatorRedirect("atlas", { ask: "scale web", goal: "ignored" })).toBe("/p/atlas?panel=gimbal&ask=scale+web");
    expect(navigatorRedirect("atlas", { ask: "x".repeat(600) })).toBe(`/p/atlas?panel=gimbal&ask=${"x".repeat(500)}`);
  });

  it("keeps the panel's scope params and ignores blanks and repeats", () => {
    expect(navigatorRedirect("atlas", { service: "svc-api", context: "health", alert: "a1", deployment: "d1" })).toBe(
      "/p/atlas?panel=gimbal&context=health&service=svc-api&deployment=d1&alert=a1"
    );
    expect(navigatorRedirect("atlas", { env: ["production", "staging"], ask: "  " })).toBe("/p/atlas?env=production&panel=gimbal");
  });

  it("encodes the slug", () => {
    expect(navigatorRedirect("a b")).toBe("/p/a%20b?panel=gimbal");
  });
});

describe("/p/<slug>/activity", () => {
  it("opens the workspace audit log filtered to the project", async () => {
    await expect(ActivityPage({ params: params("atlas") })).rejects.toThrow("redirect:/workspace/audit?project=atlas");
  });

  it("encodes the slug", () => {
    expect(activityRedirect("a b")).toBe("/workspace/audit?project=a%20b");
  });
});
