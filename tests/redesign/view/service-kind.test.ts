import { describe, expect, it } from "vitest";
import { imageRepository, providerMarkFor, serviceKind, serviceKindOf, technologyFromImage, SERVICE_MARK_KINDS, SERVICE_MARK_NAME } from "@/lib/view";
import { atlas, res, svc } from "./fixtures";

describe("imageRepository / technologyFromImage", () => {
  it("strips registry, tag and digest", () => {
    expect(imageRepository("ghcr.io/kepler/atlas-web:1.4.2")).toBe("kepler/atlas-web");
    expect(imageRepository("localhost:5000/node:20@sha256:abc")).toBe("node");
    expect(imageRepository("python:3.12-slim")).toBe("python");
  });
  it("names a technology only when the image name says it", () => {
    expect(technologyFromImage("node:20-alpine")?.mark).toBe("nodejs");
    expect(technologyFromImage("bitnami/redis:7")?.mark).toBe("redis");
    expect(technologyFromImage("postgres:16")?.technology).toBe("PostgreSQL");
    expect(technologyFromImage("mariadb:11")?.mark).toBe("mysql");
    expect(technologyFromImage("supabase/postgres:15")?.mark).toBe("supabase");
    expect(technologyFromImage("vercel/next-app")?.mark).toBe("nextjs");
    expect(technologyFromImage("ghcr.io/kepler/atlas-web:1.4.2")).toBeNull();
    expect(technologyFromImage("ghcr.io/zenith/hello-web:1")).toBeNull();
    expect(technologyFromImage("acme/nodeish")).toBeNull();
  });
});

describe("serviceKind", () => {
  const m = atlas();
  it("labels web services from their routes", () => {
    expect(serviceKind(m.services[0], m)).toEqual({ label: "Website", mark: "nodejs", technology: "Node.js" });
    expect(serviceKind(m.services[1], m)).toEqual({ label: "API service", mark: "python", technology: "Python" });
    expect(serviceKind(svc("internal"), m)).toEqual({ label: "Private API", mark: "api", technology: null });
    expect(serviceKind(svc("x"))).toEqual({ label: "Web service", mark: "web", technology: null });
  });
  it("uses the kind's generic mark when nothing names a technology", () => {
    expect(serviceKind(m.services[2], m)).toEqual({ label: "Background jobs", mark: "worker", technology: null });
    expect(serviceKind(svc("j", { kind: "cron" })).mark).toBe("cron");
    expect(serviceKind(svc("s", { kind: "static" })).label).toBe("Static site");
  });
  it("maps resources one to one", () => {
    expect(serviceKind(res("pg", "postgres"))).toEqual({ label: "Database", mark: "postgres", technology: "PostgreSQL" });
    expect(serviceKind(res("c", "redis")).label).toBe("Cache");
    expect(serviceKind(res("b", "object_store")).mark).toBe("object-storage");
    expect(serviceKind(res("q", "queue")).mark).toBe("queue");
    expect(serviceKind(res("e", "email")).mark).toBe("email");
  });
  it("falls back to unknown for ids that are not services or resources", () => {
    expect(serviceKindOf(m, "r-web").mark).toBe("unknown");
    expect(serviceKindOf(m, "pg").label).toBe("Database");
  });
});

describe("mark vocabulary", () => {
  it("names every mark", () => {
    for (const k of SERVICE_MARK_KINDS) expect(SERVICE_MARK_NAME[k]).toBeTruthy();
  });
  it("maps backend provider ids to marks", () => {
    expect(providerMarkFor("oci")).toBe("oracle");
    expect(providerMarkFor("AWS")).toBe("aws");
    expect(providerMarkFor("zenith")).toBe("zenith");
    expect(providerMarkFor("hetzner")).toBeNull();
    expect(providerMarkFor(undefined)).toBeNull();
  });
});
