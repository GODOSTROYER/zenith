import { describe, expect, it } from "vitest";
import {
  inspectorTabs,
  normalizeInspectorTab,
  resolveInspectorTarget,
  tabPatch,
} from "@/lib/view/service-inspector-panel";
import { atlas } from "../view/fixtures";

describe("service panel target", () => {
  const m = atlas();
  const serviceId = m.services[0]!.id;
  const resourceId = m.resources[0]!.id;

  it("resolves a service node from service=", () => {
    const t = resolveInspectorTarget(m, { service: serviceId });
    expect(t.type).toBe("service");
  });

  it("resolves a resource node from resource=", () => {
    const t = resolveInspectorTarget(m, { resource: resourceId });
    expect(t.type).toBe("resource");
  });

  it("resolves a resource even when an old link names it with service=", () => {
    expect(resolveInspectorTarget(m, { service: resourceId }).type).toBe("resource");
  });

  it("says missing for an id that is not in the working copy, keeping the key", () => {
    expect(resolveInspectorTarget(m, { resource: "gone" })).toEqual({ type: "missing", id: "gone", key: "resource" });
  });

  it("says none when neither key is present", () => {
    expect(resolveInspectorTarget(m, { tab: "scaling" })).toEqual({ type: "none" });
  });
});

describe("service panel tabs", () => {
  const m = atlas();
  const service = resolveInspectorTarget(m, { service: m.services[0]!.id });
  const resource = resolveInspectorTarget(m, { resource: m.resources[0]!.id });

  it("offers four tabs to a service and two to a resource", () => {
    expect(inspectorTabs(service)).toEqual(["summary", "configuration", "variables", "scaling"]);
    expect(inspectorTabs(resource)).toEqual(["summary", "configuration"]);
    expect(inspectorTabs({ type: "none" })).toEqual([]);
  });

  it("falls back to Summary for an unknown or unavailable tab", () => {
    expect(normalizeInspectorTab(undefined, inspectorTabs(service))).toBe("summary");
    expect(normalizeInspectorTab("danger", inspectorTabs(service))).toBe("summary");
    expect(normalizeInspectorTab("scaling", inspectorTabs(resource))).toBe("summary");
    expect(normalizeInspectorTab("variables", inspectorTabs(service))).toBe("variables");
  });

  it("drops tab= for Summary and writes it for the others", () => {
    expect(tabPatch("summary")).toEqual({ tab: undefined });
    expect(tabPatch("scaling")).toEqual({ tab: "scaling" });
  });
});
