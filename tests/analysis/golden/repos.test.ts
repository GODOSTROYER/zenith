/**
 * Golden tests: one small fixture tree per real repository shape from the 2026-12-09 AI-analysis
 * audit (`docs/audit/2026-12-09/ai-analysis.md`, accuracy table). Each asserts the outputs a user
 * acts on: services with kinds and ports, the build plan, datastores, and the multi-app flag.
 */
import { describe, expect, it } from "vitest";
import { isMultiAppRepository, listApps, proposeArchitecture, scopeRequirements } from "@/lib/analysis";
import { golden, serviceShapes } from "./load";

const kinds = (req: ReturnType<typeof golden>["req"]): string[] => [...new Set(req.datastores.map((d) => d.value.kind))].sort();
const build = (req: ReturnType<typeof golden>["req"], root: string) => req.builds.find((b) => b.value.root === root)?.value;
const MULTI = /^This repository holds \d+ independent apps/;

describe("golden: vercel/next-learn (course monorepo, many independent Next.js apps)", () => {
  const { req, proposal } = golden("next-learn");

  it("detects every app correctly", () => {
    expect(serviceShapes(req)).toEqual([
      "api-routes-starter[web]:3000@basics/api-routes-starter",
      "basics-final[web]:3000@basics/basics-final",
      "dynamic-routes-starter[web]:3000@basics/dynamic-routes-starter",
      "final-example[web]:3000@dashboard/final-example",
      "learn-starter[web]:3000@basics/learn-starter",
      "seo[web]:3000@seo",
      "starter-example[web]:3000@dashboard/starter-example",
    ]);
    expect(req.datastores.map((d) => `${d.value.kind}@${d.value.root}`).sort()).toEqual(["postgres@dashboard/final-example", "postgres@dashboard/starter-example"]);
  });

  it("is a multi-app repository with one clear 'choose one' unknown, and a low-confidence combined proposal", () => {
    expect(isMultiAppRepository(req)).toBe(true);
    const multi = req.unknowns.filter((u) => MULTI.test(u));
    expect(multi).toHaveLength(1);
    expect(multi[0]).toContain("7 independent apps");
    expect(multi[0]).toContain("choose one to deploy");
    expect(proposal.unresolved).toContain(multi[0]);
    expect(proposal.confidence).toBe("low");
    expect(listApps(req).map((a) => a.root)).toEqual(expect.arrayContaining(["basics/learn-starter", "dashboard/final-example", "seo"]));
  });

  it("scoped to one app, proposes just that app with its database and no multi-app unknown", () => {
    const scoped = scopeRequirements(req, "dashboard/final-example");
    expect(isMultiAppRepository(scoped)).toBe(false);
    expect(serviceShapes(scoped)).toEqual(["final-example[web]:3000@dashboard/final-example"]);
    expect(scoped.unknowns.some((u) => MULTI.test(u))).toBe(false);
    const p = proposeArchitecture(scoped, { environmentClass: "sandbox" });
    expect(p.manifest.services.map((s) => s.name)).toEqual(["final-example"]);
    expect(p.manifest.resources.map((r) => r.kind)).toEqual(["postgres"]);
  });
});

describe("golden: vercel/commerce (single Next.js app, pnpm)", () => {
  const { req } = golden("nextjs-commerce");

  it("is one web service on 3000 with a pnpm buildpack recipe and no datastore", () => {
    expect(serviceShapes(req)).toEqual(["web[web]:3000@."]);
    expect(build(req, "")).toMatchObject({ strategy: "buildpack", language: "node", installCommand: "pnpm install --frozen-lockfile", buildCommand: "pnpm run build" });
    expect(kinds(req)).toEqual([]);
    expect(isMultiAppRepository(req)).toBe(false);
  });

  it("does not call the placeholder Shopify domain in .env.example a real credential", () => {
    expect(req.findings.filter((f) => f.value.code === "secret_in_example_env")).toEqual([]);
    expect(req.risks.some((r) => r.includes("looks like a real credential"))).toBe(false);
    expect(req.envVars.find((e) => e.value.name === "SHOPIFY_STOREFRONT_ACCESS_TOKEN")?.value.classification).toBe("secret");
  });
});

describe("golden: BretFisher/node-docker-good-defaults (EXPOSE $PORT 9229 9230)", () => {
  const { req, proposal } = golden("node-docker");

  it("resolves EXPOSE $PORT from ARG PORT=3000 and never picks the debugger port", () => {
    expect(serviceShapes(req)).toEqual(["web[web]:3000@."]);
    const web = req.services[0].value;
    expect(web.port!.confidence).toBe("high");
    expect(web.healthPath?.value).toBe("/healthz");
    expect(proposal.manifest.services[0].port).toBe(3000);
    expect(req.risks.some((r) => r.includes("9229") && r.includes("debugger"))).toBe(true);
    expect(req.risks.some((r) => r.startsWith("Port mismatch"))).toBe(false);
  });

  it("builds from the Dockerfile and finds MongoDB", () => {
    expect(build(req, "")).toMatchObject({ strategy: "dockerfile", dockerfile: "Dockerfile" });
    expect(kinds(req)).toEqual(["mongodb"]);
  });
});

describe("golden: sahat/hackathon-starter (Express, no Dockerfile, PORT || OPENSHIFT_NODEJS_PORT || 8080)", () => {
  const { req } = golden("hackathon-starter");

  it("takes 8080 from the end of the env fallback chain, not the Express default 3000", () => {
    expect(serviceShapes(req)).toEqual(["web[web]:8080@."]);
    expect(req.services[0].value.port!.evidence.some((e) => e.rule === "env-default:PORT")).toBe(true);
    expect(build(req, "")).toMatchObject({ strategy: "buildpack", installCommand: "npm ci" });
    expect(kinds(req)).toEqual(["email", "mongodb"]);
  });

  it("raises no credential alarm for placeholders and model names in .env.example", () => {
    expect(req.findings).toEqual([]);
    expect(req.risks.some((r) => r.includes("looks like a real credential"))).toBe(false);
  });

  it("does not report `patches/passport+0.7.0.patch` or an apostrophe in a font name as refused unsafe paths", () => {
    expect(req.risks.some((r) => r.includes("refused"))).toBe(false);
  });
});

describe("golden: testdrivenio/django-on-docker (gunicorn behind nginx, expose: 8000, Postgres)", () => {
  const { req } = golden("django-on-docker");

  it("makes the gunicorn service a web service on 8000, not a worker", () => {
    expect(serviceShapes(req)).toEqual(["app[web]:8000@app", "nginx[web]:80@nginx"]);
    expect(req.services.some((s) => s.value.kind === "worker")).toBe(false);
    expect(req.services.find((s) => s.value.name === "app")!.value.startCommand?.value).toBe("/home/app/web/entrypoint.prod.sh gunicorn hello_django.wsgi:application --bind 0.0.0.0:8000");
  });

  it("builds from Dockerfile.prod over the dev Dockerfile, with Postgres and the Django migration", () => {
    expect(build(req, "app")).toMatchObject({ strategy: "dockerfile", dockerfile: "app/Dockerfile.prod" });
    expect(build(req, "nginx")).toMatchObject({ strategy: "dockerfile", dockerfile: "nginx/Dockerfile" });
    expect(kinds(req)).toEqual(["postgres"]);
    expect(req.migrations.map((m) => m.value.command)).toEqual(["python manage.py migrate --noinput"]);
  });
});

describe("golden: dockersamples/example-voting-app (compose wiring vote, result, worker)", () => {
  const { req, proposal } = golden("voting-app");

  it("finds vote and result as web services and the .NET worker as a worker", () => {
    expect(serviceShapes(req)).toEqual(["result[web]:80@result", "vote[web]:80@vote", "worker[worker]@worker"]);
    expect(req.services.find((s) => s.value.name === "worker")!.value.startCommand?.value).toBe("dotnet Worker.dll");
    expect(kinds(req)).toEqual(["postgres", "redis"]);
  });

  it("is one system, not a multi-app repository, and the profile-gated seed job is not deployed", () => {
    expect(isMultiAppRepository(req)).toBe(false);
    expect(req.unknowns.some((u) => MULTI.test(u))).toBe(false);
    expect(req.services.some((s) => s.value.name.startsWith("seed"))).toBe(false);
    expect(proposal.manifest.resources.map((r) => r.kind).sort()).toEqual(["postgres", "redis"]);
  });
});

describe("golden: tiangolo/full-stack-fastapi-template (FastAPI + Vite + Postgres, image+build compose, Playwright)", () => {
  const { req } = golden("fastapi-template");

  it("proposes the backend on 8000 with its health check and the frontend as a static site, nothing else", () => {
    expect(serviceShapes(req)).toEqual(["backend[web]:8000@backend", "frontend[static]@frontend"]);
    expect(req.services.find((s) => s.value.name === "backend")!.value.healthPath?.value).toBe("/api/v1/utils/health-check/");
    expect(req.services.some((s) => s.value.image !== undefined)).toBe(false);
  });

  it("never builds the frontend from Dockerfile.playwright, and finds Postgres and alembic", () => {
    expect(build(req, "backend")).toMatchObject({ strategy: "dockerfile", dockerfile: "backend/Dockerfile" });
    expect(build(req, "frontend")).toMatchObject({ strategy: "dockerfile", dockerfile: "frontend/Dockerfile" });
    expect(kinds(req)).toEqual(["postgres"]);
    expect(req.migrations.map((m) => m.value.tool)).toEqual(["alembic"]);
    expect(isMultiAppRepository(req)).toBe(false);
  });
});

describe("golden: static sites", () => {
  const staticSite = (shape: string) => {
    const g = golden(shape);
    expect(serviceShapes(g.req)).toEqual(["web[static]@."]);
    expect(g.proposal.manifest.services).toHaveLength(1);
    expect(g.proposal.manifest.services[0]).toMatchObject({ kind: "static" });
    expect(g.proposal.manifest.services[0].port).toBeUndefined();
    expect(g.req.risks.some((r) => r.startsWith("No Dockerfile"))).toBe(false);
    return { ...g, plan: build(g.req, "")! };
  };

  it("github/personal-website (Jekyll): bundle exec jekyll build into _site", () => {
    const { req, plan, snapshot } = staticSite("jekyll");
    expect(plan).toMatchObject({ strategy: "static", language: "ruby", installCommand: "bundle install", buildCommand: "bundle exec jekyll build", outputDir: "_site" });
    expect(req.frameworks.map((f) => `${f.value.name}:${f.value.role}`)).toEqual(["Jekyll:static"]);
    // the site config and layout directories reach the analysis (one marker per layout directory)
    expect(snapshot.files.map((f) => f.path)).toEqual(expect.arrayContaining(["_config.yml", "Gemfile", "index.html"]));
    expect(snapshot.files.filter((f) => f.path.startsWith("_posts/"))).toHaveLength(1);
  });

  it("Hugo: hugo --minify into public", () => {
    const { plan, req } = staticSite("hugo");
    expect(plan).toMatchObject({ strategy: "static", buildCommand: "hugo --minify", outputDir: "public" });
    expect(plan.installCommand).toBeUndefined();
    expect(req.frameworks.map((f) => f.value.name)).toEqual(["Hugo"]);
  });

  it("Astro: the package manager's build script into dist", () => {
    const { plan } = staticSite("astro");
    expect(plan).toMatchObject({ strategy: "static", language: "node", installCommand: "pnpm install --frozen-lockfile", buildCommand: "pnpm run build", outputDir: "dist" });
  });

  it("Eleventy: the build script into _site, even with a `start` dev-server script", () => {
    const { plan } = staticSite("eleventy");
    expect(plan).toMatchObject({ strategy: "static", language: "node", installCommand: "npm ci", buildCommand: "npm run build", outputDir: "_site" });
  });

  it("plain HTML: no build, publish the directory as-is", () => {
    const { plan } = staticSite("plain-static");
    expect(plan).toMatchObject({ strategy: "static", outputDir: "." });
    expect(plan.buildCommand).toBeUndefined();
  });
});
