import { describe, expect, it } from "vitest";
import { Manifest } from "@/lib/domain/types";
import { summarizeForSource } from "@/lib/analysis/summary";
import { parseEditableManifest } from "@/lib/actions/defs/_manifest";
import { looksSecretKey } from "@/lib/resources/secrets";
import { analyzeFiles } from "./helpers";
import { nextjsPrismaRedis } from "./fixtures/nextjs-prisma-redis";

const GITHUB = { kind: "github" as const, repo: "https://github.com/acme/shop", commit: "a".repeat(40) };

const nextApp = (name: string) => ({
  [`apps/${name}/package.json`]: JSON.stringify({ name, scripts: { build: "next build", start: "next start" }, dependencies: { next: "14.2.0", react: "18.3.0" } }),
  [`apps/${name}/app/page.tsx`]: "export default function Page() { return null; }",
});
const course: Record<string, string> = {
  "package.json": JSON.stringify({ name: "course", private: true, workspaces: ["apps/*"] }),
  ...nextApp("basics"),
  ...nextApp("dashboard"),
  ...nextApp("seo"),
};

describe("summarizeForSource", () => {
  it("summarizes a single app and proposes a valid manifest", () => {
    const { req } = analyzeFiles(nextjsPrismaRedis, GITHUB);
    const plan = summarizeForSource(req, {});
    expect(plan.multiApp).toBe(false);
    expect(plan.needsAppChoice).toBe(false);
    expect(plan.apps.length).toBeGreaterThanOrEqual(1);
    expect(plan.services.some((s) => s.kind === "web" && s.port === 3000)).toBe(true);
    expect(plan.datastores.map((d) => d.kind)).toEqual(expect.arrayContaining(["postgres", "redis"]));
    expect(plan.envVars.find((e) => e.name === "DATABASE_URL")?.classification).toBe("secret");
    expect(plan.builds[0]).toMatchObject({ root: "", strategy: "dockerfile", dockerfile: "Dockerfile" });
    expect(plan.migrations.some((m) => m.tool === "prisma")).toBe(true);
    expect(plan.proposal).toBeDefined();
    const manifest = plan.proposal!.manifest;
    expect(Manifest.safeParse(manifest).success).toBe(true);
    expect(manifest.services.length).toBeGreaterThan(0);
    expect(manifest.resources.map((r) => r.kind)).toEqual(expect.arrayContaining(["postgres", "redis"]));
    // The same strict validation Apply uses accepts it unchanged.
    expect(parseEditableManifest(manifest, false).ok).toBe(true);
  });

  it("asks for an app instead of proposing a multi-app repository as one system", () => {
    const { req } = analyzeFiles(course, GITHUB);
    const plan = summarizeForSource(req, {});
    expect(plan.multiApp).toBe(true);
    expect(plan.needsAppChoice).toBe(true);
    expect(plan.proposal).toBeUndefined();
    expect(plan.services).toEqual([]);
    expect(plan.apps.map((a) => a.root)).toEqual(expect.arrayContaining(["apps/basics", "apps/dashboard", "apps/seo"]));
  });

  it("scopes to the chosen app root and proposes only that app", () => {
    const { req } = analyzeFiles(course, GITHUB);
    const plan = summarizeForSource(req, { root: "apps/dashboard" });
    expect(plan.needsAppChoice).toBe(false);
    expect(plan.root).toBe("apps/dashboard");
    expect(plan.services.length).toBeGreaterThan(0);
    expect(plan.services.every((s) => s.root === "apps/dashboard")).toBe(true);
    expect(plan.builds.every((b) => b.root === "apps/dashboard")).toBe(true);
    expect(plan.proposal!.manifest.services.length).toBeGreaterThan(0);
    expect(plan.proposal!.manifest.services.length).toBeLessThanOrEqual(plan.services.length);
    // Still the full list, so the picker can switch apps.
    expect(plan.apps.length).toBeGreaterThanOrEqual(3);
  });

  it("distinguishes an explicit root app from the whole repository and excludes dependencies of nested apps", () => {
    const files = {
      ...course,
      "package.json": JSON.stringify({ name: "root-web", scripts: { start: "next start" }, dependencies: { next: "14.2.0" } }),
      "app/page.tsx": "export default function Page() { return null; }",
      "apps/basics/package.json": JSON.stringify({ name: "basics", scripts: { start: "next start" }, dependencies: { next: "14.2.0", ioredis: "5" } }),
      "apps/basics/lib/cache.ts": "const Redis = require('ioredis'); const cache = new Redis(process.env.REDIS_URL);",
    };
    const { req } = analyzeFiles(files, GITHUB);
    const index = summarizeForSource(req, {});
    expect(index.needsAppChoice).toBe(true);
    expect(req.datastores.some(d => d.value.root === "apps/basics" && d.value.kind === "redis")).toBe(true);
    const root = summarizeForSource(req, { root: "" });
    expect(root.root).toBe("");
    expect(root.needsAppChoice).toBe(false);
    expect(root.services.length).toBeGreaterThan(0);
    expect(root.services.every(s => s.root === "")).toBe(true);
    expect(root.builds.every(b => b.root === "")).toBe(true);
    expect(root.datastores.map(d => d.kind)).not.toContain("redis");
    expect(root.envVars.map(e => e.name)).not.toContain("REDIS_URL");
    expect(root.proposal!.manifest.resources.map(r => r.kind)).not.toContain("redis");
  });

  it("never leaks a hard-coded secret, a .env value or any env default into the serialized plan", () => {
    const files: Record<string, string> = {
      "package.json": JSON.stringify({ name: "api", scripts: { start: "node server.js" }, dependencies: { express: "4", pg: "8" } }),
      "server.js": [
        "require('express')().listen(process.env.PORT || 3000);",
        "const a = process.env.API_TOKEN || 'tok_live_abcdef1234567890abcdef';",
        "const b = process.env.SESSION_SECRET ?? 'hunter2';",
        "const c = process.env.STRIPE_KEY || 'sk_live_4eC39HqLyjWDarjtT1zdp7dc';",
        "const d = process.env.SERVICE_NAME || 'billing-canary-default';",
        "const e = process.env.CONNECTION || 'postgres://user:pw@db.example.com/x';",
        "const gh = 'ghp_16C7e42F292c6912E7710c838347Ae178B4a';",
        "const pg = new (require('pg').Pool)({ connectionString: process.env.DATABASE_URL });",
      ].join("\n"),
      ".env": "DATABASE_URL=postgres://admin:envcanarypw@prod.internal/db\nSESSION_SECRET=dotenv-canary-value\n",
      ".env.example": "SESSION_SECRET=example-canary-value\nSERVICE_NAME=example-config-canary\n",
    };
    const { req } = analyzeFiles(files, GITHUB);
    const plan = summarizeForSource(req, {});
    const text = JSON.stringify(plan);
    for (const canary of ["tok_live_abcdef", "hunter2", "sk_live_4eC39", "user:pw@", "ghp_16C7e42", "envcanarypw", "dotenv-canary-value", "example-canary-value", "example-config-canary", "billing-canary-default"])
      expect(text, canary).not.toContain(canary);
    expect(text).not.toContain("defaultValue");
    expect(plan.envVars.map((e) => e.name)).toEqual(expect.arrayContaining(["API_TOKEN", "SESSION_SECRET", "STRIPE_KEY"]));
    for (const svc of plan.proposal!.manifest.services)
      for (const entry of svc.env) {
        expect(entry.value, entry.key).toBeUndefined();
        expect(entry.secretRef, entry.key).toMatch(/^vault:/);
      }
    const env = plan.proposal!.manifest.services.flatMap((s) => s.env);
    for (const k of ["API_TOKEN", "SESSION_SECRET", "STRIPE_KEY"]) expect(env.find((e) => e.key === k)).toEqual({ key: k, secretRef: `vault:${k}` });
    expect(env.filter((e) => looksSecretKey(e.key)).every((e) => e.value === undefined)).toBe(true);
  });
});

describe("summarizeForSource manifest hygiene", () => {
  it("drops hand-set env keys that a binding already injects", async () => {
    const { djangoCeleryPostgres } = await import("./fixtures/django-celery-postgres");
    const { validateManifest } = await import("@/lib/domain/graph");
    const { req } = analyzeFiles(djangoCeleryPostgres, GITHUB);
    const manifest = summarizeForSource(req, {}).proposal!.manifest;
    expect(validateManifest(manifest).filter((i) => i.level === "error" && i.path?.includes(".env."))).toEqual([]);
  });
});
