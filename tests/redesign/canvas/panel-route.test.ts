/** The panel route's pure helpers: what the URL says, and how it is written. */
import { describe, expect, it } from "vitest";
import {
  isPanelName,
  mergePanelParams,
  PANEL_NAMES,
  panelSearch,
  readPanelRoute,
} from "@/components/canvas/use-panel-route";

describe("isPanelName", () => {
  it("accepts the fourteen names and nothing else", () => {
    expect(PANEL_NAMES).toHaveLength(14);
    for (const name of PANEL_NAMES) expect(isPanelName(name)).toBe(true);
    for (const v of ["", "Service", "inspector", "service ", null, undefined]) expect(isPanelName(v)).toBe(false);
  });
});

describe("readPanelRoute", () => {
  it("reads the panel and every other key except env", () => {
    expect(readPanelRoute("?env=staging&panel=service&service=api&tab=logs")).toEqual({
      panel: "service",
      params: { service: "api", tab: "logs" },
    });
  });

  it("accepts URLSearchParams as well as a string", () => {
    expect(readPanelRoute(new URLSearchParams("panel=gimbal&q=hi"))).toEqual({ panel: "gimbal", params: { q: "hi" } });
  });

  it("ignores an unknown panel but keeps the other params", () => {
    expect(readPanelRoute("env=prod&panel=nope&service=api")).toEqual({ panel: null, params: { service: "api" } });
  });

  it("has no panel and no params on a bare URL", () => {
    expect(readPanelRoute("")).toEqual({ panel: null, params: {} });
    expect(readPanelRoute("?env=staging")).toEqual({ panel: null, params: {} });
  });
});

describe("panelSearch", () => {
  it("writes env first, then panel, then params", () => {
    expect(panelSearch("staging", "service", { service: "api", tab: "logs" })).toBe(
      "?env=staging&panel=service&service=api&tab=logs"
    );
  });

  it("never writes env or panel from params", () => {
    expect(panelSearch("staging", "domains", { env: "prod", panel: "gimbal", route: "r1" })).toBe(
      "?env=staging&panel=domains&route=r1"
    );
  });

  it("drops undefined and empty values", () => {
    expect(panelSearch("staging", "service", { service: "api", tab: undefined, q: "" })).toBe(
      "?env=staging&panel=service&service=api"
    );
  });

  it("omits a missing env and a null panel; empty when nothing is left", () => {
    expect(panelSearch(null, "gimbal")).toBe("?panel=gimbal");
    expect(panelSearch(undefined, null, { service: "api" })).toBe("?service=api");
    expect(panelSearch("staging", null)).toBe("?env=staging");
    expect(panelSearch(null, null)).toBe("");
    expect(panelSearch("", null, {})).toBe("");
  });

  it("encodes values", () => {
    expect(panelSearch("staging", "gimbal", { q: "why is api slow?" })).toBe("?env=staging&panel=gimbal&q=why+is+api+slow%3F");
  });

  it("round-trips through readPanelRoute", () => {
    const params = { service: "api", tab: "logs & metrics" };
    expect(readPanelRoute(panelSearch("staging", "service", params))).toEqual({ panel: "service", params });
  });
});

describe("mergePanelParams", () => {
  it("overrides and adds keys, keeping the rest", () => {
    expect(mergePanelParams({ service: "api", tab: "logs" }, { tab: "metrics", range: "1h" })).toEqual({
      service: "api",
      tab: "metrics",
      range: "1h",
    });
  });

  it("removes a key set to undefined or empty once written", () => {
    const merged = mergePanelParams({ service: "api", tab: "logs", q: "x" }, { tab: undefined, q: "" });
    expect(panelSearch("staging", "service", merged)).toBe("?env=staging&panel=service&service=api");
  });

  it("does not mutate the current params", () => {
    const current = Object.freeze({ service: "api" });
    mergePanelParams(current, { service: "web" });
    expect(current).toEqual({ service: "api" });
  });
});
