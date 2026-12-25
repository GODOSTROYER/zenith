import { describe, expect, it } from "vitest";
import type { Output } from "@/lib/domain/types";
import { bindingFacts, bindingsOf, nodeAddress, primaryHost, routesFor, sourceLabel } from "@/lib/view";
import { atlas, route } from "./fixtures";

describe("primaryHost", () => {
  const m = atlas();
  it("reads the route bound with http", () => {
    expect(primaryHost(m, "web")).toEqual({ host: "atlas.zenith.app", source: "route", simulated: false });
    expect(primaryHost(m, "api")?.host).toBe("api.atlas.app");
    expect(primaryHost(m, "worker")).toBeNull();
  });
  it("puts custom domains before managed ones and keeps a path prefix", () => {
    const two = { ...m, routes: [...m.routes, route("r2", "www.atlas.app", { managedDns: false, pathPrefix: "/app", tls: false })], bindings: [...m.bindings, { id: "b9", from: "r2", to: "web", capability: "http" as const }] };
    expect(routesFor(two, "web").map((r) => r.id)).toEqual(["r2", "r-web"]);
    expect(primaryHost(two, "web")).toEqual({ host: "www.atlas.app/app", source: "route", simulated: false });
  });
  it("prefers what the provider reported, with its simulated flag", () => {
    const outputs: Output[] = [{ key: "u", label: "URL", value: "https://web--prod.atlas.zenith.test", kind: "url", targetId: "web", simulated: true }];
    expect(primaryHost(m, "web", outputs)).toEqual({ host: "web--prod.atlas.zenith.test", url: "https://web--prod.atlas.zenith.test", source: "output", simulated: true });
  });
  it("carries a link only for a url output: a route, a hostname or a reported address has none", () => {
    const out = (o: Partial<Output>): Output[] => [{ key: "u", label: "l", value: "https://atlas.zenith.app/", kind: "url", targetId: "dns_record/atlas.zenith.app", simulated: false, ...o }];
    // The verifier names the hostname, not the service.
    expect(primaryHost(m, "web", out({}))).toEqual({ host: "atlas.zenith.app", url: "https://atlas.zenith.app/", source: "output", simulated: false });
    expect(primaryHost(m, "web", out({ kind: "text" }))).not.toHaveProperty("url");
    expect(primaryHost(m, "web", out({ kind: "hostname", value: "atlas.zenith.app", targetId: "web" }))).toEqual({ host: "atlas.zenith.app", source: "output", simulated: false });
    // Proof of one hostname, or of one path under it, says nothing about another.
    expect(primaryHost(m, "api", out({}))).not.toHaveProperty("url");
    expect(primaryHost(m, "web", out({ value: "https://atlas.zenith.app/admin" }))).not.toHaveProperty("url");
    expect(primaryHost(m, "web", out({ value: "http://atlas.zenith.app/" }))).not.toHaveProperty("url");
  });
});

describe("nodeAddress / sourceLabel", () => {
  const m = atlas();
  it("falls back to the source for unrouted services", () => {
    expect(nodeAddress(m, "worker")).toEqual({ text: "src/worker", kind: "source", simulated: false });
    expect(sourceLabel({ source: { type: "image", image: "node:20" } })).toBe("node:20");
  });
  it("shows a resource's connection host without scheme or credentials", () => {
    const outputs: Output[] = [{ key: "c", label: "conn", value: "postgres://user:pw@pg.prod.atlas.test:5432/app", kind: "connection", targetId: "pg" }];
    expect(nodeAddress(m, "pg", outputs)).toEqual({ text: "pg.prod.atlas.test:5432/app", kind: "connection", simulated: false });
    expect(nodeAddress(m, "pg")).toBeNull();
  });
});

describe("bindingFacts", () => {
  const m = atlas();
  it("describes a database binding with the default port and injected keys", () => {
    expect(bindingFacts(m, "b4")).toEqual({
      id: "b4",
      from: { id: "api", name: "api", type: "service" },
      to: { id: "pg", name: "pg", type: "resource" },
      capability: "sql",
      capabilityLabel: "Reads and writes the database",
      network: "Private network",
      protocol: { label: "PostgreSQL", port: 5432, portSource: "default" },
      envKeys: ["PG_URL", "PG_HOST", "PG_PORT", "PG_USER", "PG_PASSWORD", "PG_DATABASE"],
      note: "api reads and writes orders",
    });
  });
  it("uses the service port for http and marks public routes", () => {
    expect(bindingFacts(m, "b3")?.protocol).toEqual({ label: "HTTP", port: 8080, portSource: "service" });
    expect(bindingFacts(m, "b1")?.network).toBe("Public internet");
    expect(bindingFacts(m, "nope")).toBeNull();
  });
  it("bindingsOf splits by direction", () => {
    expect(bindingsOf(m, "api")).toEqual({ outgoing: ["b4"], incoming: ["b2", "b3"] });
  });
});
