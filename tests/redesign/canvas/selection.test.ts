/** Canvas selection ↔ URL: what a URL selects, what a click opens, legacy `?select=`. */
import { describe, expect, it } from "vitest";
import {
  routeForBinding,
  routeForNode,
  selectionFromRoute,
  translateLegacySelect,
  type NodeRole,
} from "@/components/canvas/selection";
import { panelSearch, readPanelRoute } from "@/components/canvas/use-panel-route";

describe("selectionFromRoute", () => {
  it("selects nothing without a panel, even when ids are in the URL", () => {
    expect(selectionFromRoute(null, { service: "api", binding: "b1" })).toEqual({ nodeId: null, bindingId: null });
  });

  it("selects the service, resource or route the open panel carries", () => {
    expect(selectionFromRoute("service", { service: "api" })).toEqual({ nodeId: "api", bindingId: null });
    expect(selectionFromRoute("service", { resource: "pg" })).toEqual({ nodeId: "pg", bindingId: null });
    expect(selectionFromRoute("domains", { route: "r1" })).toEqual({ nodeId: "r1", bindingId: null });
  });

  it("selects from any panel that carries an id, not only the inspector", () => {
    for (const panel of ["domains", "recovery", "backups", "simulate", "health-checks"] as const)
      expect(selectionFromRoute(panel, { service: "api" }).nodeId).toBe("api");
    expect(selectionFromRoute("backups", { resource: "pg" }).nodeId).toBe("pg");
  });

  it("prefers service over resource over route", () => {
    expect(selectionFromRoute("domains", { service: "web", route: "r1" }).nodeId).toBe("web");
    expect(selectionFromRoute("service", { resource: "pg", route: "r1" }).nodeId).toBe("pg");
  });

  it("selects an edge from binding", () => {
    expect(selectionFromRoute("connection", { binding: "b1" })).toEqual({ nodeId: null, bindingId: "b1" });
  });

  it("treats empty ids as no selection", () => {
    expect(selectionFromRoute("service", { service: "" })).toEqual({ nodeId: null, bindingId: null });
  });

  it("a panel without ids selects nothing", () => {
    expect(selectionFromRoute("gimbal", { q: "hi" })).toEqual({ nodeId: null, bindingId: null });
  });
});

describe("routeForNode / routeForBinding", () => {
  it("a service opens the service panel with service=<id>", () => {
    expect(routeForNode("api", "service")).toEqual({ panel: "service", params: { service: "api" } });
  });

  it("a resource opens the service panel with resource=<id>", () => {
    expect(routeForNode("pg", "resource")).toEqual({ panel: "service", params: { resource: "pg" } });
  });

  it("an unfolded route opens domains with route=<id>", () => {
    expect(routeForNode("r1", "route")).toEqual({ panel: "domains", params: { route: "r1" } });
  });

  it("an edge opens connection with binding=<id>", () => {
    expect(routeForBinding("b1")).toEqual({ panel: "connection", params: { binding: "b1" } });
  });

  it("a click round-trips: the URL it writes selects the same element", () => {
    for (const [id, role] of [
      ["api", "service"],
      ["pg", "resource"],
      ["r1", "route"],
    ] as [string, NodeRole][]) {
      const { panel, params } = routeForNode(id, role);
      const read = readPanelRoute(panelSearch("staging", panel, params));
      expect(selectionFromRoute(read.panel, read.params).nodeId).toBe(id);
    }
    const b = routeForBinding("b1");
    const read = readPanelRoute(panelSearch("staging", b.panel, b.params));
    expect(selectionFromRoute(read.panel, read.params).bindingId).toBe("b1");
  });
});

describe("translateLegacySelect", () => {
  // atlas: r-web folds into web; r-shared is drawn on its own.
  const drawn: Record<string, { role: NodeRole; id: string }> = {
    web: { role: "service", id: "web" },
    api: { role: "service", id: "api" },
    pg: { role: "resource", id: "pg" },
    "r-web": { role: "service", id: "web" },
    "r-shared": { role: "route", id: "r-shared" },
  };
  const resolve = (id: string) => drawn[id] ?? null;

  it("translates a service", () => {
    expect(translateLegacySelect("api", resolve)).toEqual({ panel: "service", params: { service: "api" } });
  });

  it("translates a resource", () => {
    expect(translateLegacySelect("pg", resolve)).toEqual({ panel: "service", params: { resource: "pg" } });
  });

  it("resolves a folded route to its service", () => {
    expect(translateLegacySelect("r-web", resolve)).toEqual({ panel: "service", params: { service: "web" } });
  });

  it("translates an unfolded route to domains", () => {
    expect(translateLegacySelect("r-shared", resolve)).toEqual({ panel: "domains", params: { route: "r-shared" } });
  });

  it("returns null for an unknown id, null or empty", () => {
    expect(translateLegacySelect("ghost", resolve)).toBeNull();
    expect(translateLegacySelect(null, resolve)).toBeNull();
    expect(translateLegacySelect("", resolve)).toBeNull();
  });
});
