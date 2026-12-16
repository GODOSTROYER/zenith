import type { Binding, DeploymentStep, Resource, Route, Service } from "@/lib/domain/types";
import type { ManifestGraph } from "@/lib/view";

export const svc = (id: string, patch: Partial<Service> = {}): Service => ({
  id,
  name: id,
  kind: "web",
  source: { type: "blueprint", blueprint: id },
  size: "small",
  replicas: 1,
  env: [],
  ownership: "managed",
  ...patch,
});

export const res = (id: string, kind: Resource["kind"], patch: Partial<Resource> = {}): Resource => ({
  id,
  name: id,
  kind,
  config: {},
  size: "small",
  ownership: "managed",
  ...patch,
});

export const route = (id: string, host: string, patch: Partial<Route> = {}): Route => ({
  id,
  host,
  pathPrefix: "/",
  tls: true,
  managedDns: true,
  ...patch,
});

export const bind = (id: string, from: string, to: string, capability: Binding["capability"], note?: string): Binding => ({
  id,
  from,
  to,
  capability,
  ...(note ? { note } : {}),
});

/** web (public) → api (public, api.*) → pg; worker → redis; nothing routes to worker. */
export const atlas = (): ManifestGraph => ({
  services: [
    svc("web", { source: { type: "image", image: "node:20-alpine" }, port: 3000 }),
    svc("api", { source: { type: "image", image: "docker.io/library/python:3.12-slim" }, port: 8080, replicas: 3 }),
    svc("worker", { kind: "worker", source: { type: "git", repo: "team/atlas", ref: "main", contextDir: "src/worker" } }),
  ],
  resources: [res("pg", "postgres"), res("cache", "redis")],
  routes: [route("r-web", "atlas.zenith.app"), route("r-api", "api.atlas.app", { managedDns: false })],
  bindings: [
    bind("b1", "r-web", "web", "http"),
    bind("b2", "r-api", "api", "http"),
    bind("b3", "web", "api", "http"),
    bind("b4", "api", "pg", "sql", "api reads and writes orders"),
    bind("b5", "worker", "cache", "cache"),
  ],
});

export const step = (seq: number, phase: DeploymentStep["phase"], status: DeploymentStep["status"], ms?: [number, number], error?: string): DeploymentStep => ({
  id: `s${seq}`,
  seq,
  phase,
  title: `${phase} ${seq}`,
  targetId: "",
  status,
  ...(ms ? { startedAt: new Date(ms[0]).toISOString(), endedAt: new Date(ms[1]).toISOString() } : {}),
  ...(error ? { error } : {}),
});
