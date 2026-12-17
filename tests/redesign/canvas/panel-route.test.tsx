/**
 * usePanelRoute against a fake Next router: open pushes, set replaces and
 * merges, close keeps env, hrefFor builds the same URL without navigating.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const nav = vi.hoisted(() => ({
  pathname: "/p/atlas",
  search: "",
  push: [] as string[],
  replace: [] as string[],
}));

vi.mock("next/navigation", () => {
  const router = {
    push: (href: string) => {
      nav.push.push(href);
    },
    replace: (href: string) => {
      nav.replace.push(href);
    },
    back: () => {},
    forward: () => {},
    refresh: () => {},
    prefetch: () => {},
  };
  return {
    useRouter: () => router,
    usePathname: () => nav.pathname,
    useSearchParams: () => new URLSearchParams(nav.search),
  };
});

import { usePanelRoute, type PanelRoute } from "@/components/canvas/use-panel-route";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
let route: PanelRoute | null = null;

function Probe() {
  route = usePanelRoute();
  return null;
}

/** Point the fake router (and the live location) at `search`, then render. */
function renderAt(search: string): PanelRoute {
  nav.search = search;
  window.history.replaceState(null, "", `${nav.pathname}${search ? `?${search.replace(/^\?/, "")}` : ""}`);
  if (!host) {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  }
  act(() => root!.render(createElement(Probe)));
  return route!;
}

beforeEach(() => {
  nav.push = [];
  nav.replace = [];
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  route = null;
  window.history.replaceState(null, "", "/");
});

describe("usePanelRoute", () => {
  it("reads panel and params, env excluded", () => {
    const r = renderAt("env=staging&panel=service&service=api&tab=logs");
    expect(r.panel).toBe("service");
    expect(r.params).toEqual({ service: "api", tab: "logs" });
  });

  it("ignores an unknown panel name", () => {
    const r = renderAt("env=staging&panel=bogus&service=api");
    expect(r.panel).toBeNull();
    expect(r.params).toEqual({ service: "api" });
  });

  it("open pushes the panel with env first and replaces other params", () => {
    const r = renderAt("env=staging&panel=service&service=api&tab=logs");
    act(() => r.open("connection", { binding: "b1", tab: undefined }));
    expect(nav.push).toEqual(["/p/atlas?env=staging&panel=connection&binding=b1"]);
    expect(nav.replace).toEqual([]);
  });

  it("set replaces, merging into the open panel's params; undefined removes a key", () => {
    const r = renderAt("env=staging&panel=service&service=api&tab=logs");
    act(() => r.set({ tab: "metrics" }));
    act(() => r.set({ tab: undefined }));
    expect(nav.replace).toEqual([
      "/p/atlas?env=staging&panel=service&service=api&tab=metrics",
      "/p/atlas?env=staging&panel=service&service=api",
    ]);
    expect(nav.push).toEqual([]);
  });

  it("set does nothing when no panel is open", () => {
    const r = renderAt("env=staging");
    act(() => r.set({ tab: "x" }));
    expect(nav.replace).toEqual([]);
    expect(nav.push).toEqual([]);
  });

  it("close pushes the bare canvas, keeping env only", () => {
    const r = renderAt("env=production&panel=domains&route=r1");
    act(() => r.close());
    expect(nav.push).toEqual(["/p/atlas?env=production"]);
  });

  it("close without env goes to the bare path", () => {
    const r = renderAt("panel=gimbal");
    act(() => r.close());
    expect(nav.push).toEqual(["/p/atlas"]);
  });

  it("hrefFor builds the link without navigating", () => {
    const r = renderAt("env=staging");
    expect(r.hrefFor("incident", { alert: "a1", empty: "" })).toBe("/p/atlas?env=staging&panel=incident&alert=a1");
    expect(nav.push).toEqual([]);
    expect(nav.replace).toEqual([]);
  });

  it("prefers the live env over a stale router snapshot", () => {
    const r = renderAt("panel=service&service=api");
    // ProjectProvider writes env with history.replaceState before the router reports it
    window.history.replaceState(null, "", "/p/atlas?env=staging&panel=service&service=api");
    expect(r.hrefFor("review")).toBe("/p/atlas?env=staging&panel=review");
  });

  it("returns a stable object while the URL does not change", () => {
    const a = renderAt("env=staging&panel=service&service=api");
    const b = renderAt("env=staging&panel=service&service=api");
    expect(b).toBe(a);
    const c = renderAt("env=staging&panel=service&service=web");
    expect(c).not.toBe(a);
    expect(c.params).toEqual({ service: "web" });
  });
});
