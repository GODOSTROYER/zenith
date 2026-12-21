/**
 * Detector accuracy fixes from the 2026-12-09 AI-analysis audit ("Remaining for production" item 6):
 * ports, compose `expose:`, static-site generators, example-env credential false positives, unusual
 * path names, multi-app repositories and Dockerfile choice. Each fix is tested in both directions.
 */
import { describe, expect, it } from "vitest";
import { importCompose } from "@/lib/importers/compose";
import { isMultiAppRepository, snapshotFromFiles } from "@/lib/analysis";
import { parseEnvFile, redactEnvFile } from "@/lib/analysis/envfile";
import { isPlaceholderValue } from "@/lib/analysis/text";
import { analyzeFiles, service } from "./helpers";

const pkg = (deps: Record<string, string>, extra: Record<string, unknown> = {}) => JSON.stringify({ name: "app", dependencies: deps, ...extra });

/* --------------------------------- ports --------------------------------- */

describe("ports: Dockerfile variables and debugger ports", () => {
  it("resolves EXPOSE ${PORT} and ENV PORT=$PORT from ARG/ENV defaults", () => {
    const { req } = analyzeFiles({
      "package.json": pkg({ express: "4" }),
      Dockerfile: "FROM node:20\nARG APP_PORT=8000\nENV PORT=${APP_PORT}\nEXPOSE ${PORT}\nCMD [\"node\",\"server.js\"]\n",
    });
    const web = service(req, "web");
    expect(web.port?.value).toBe(8000);
    expect(web.port?.confidence).toBe("high");
    expect(web.port?.evidence.map((e) => e.rule)).toEqual(expect.arrayContaining(["dockerfile:EXPOSE", "dockerfile:ENV"]));
  });

  it("uses a `${VAR:-default}` default and an ENV set in the legacy `ENV KEY value` form", () => {
    const { req } = analyzeFiles({ "package.json": pkg({ express: "4" }), Dockerfile: "FROM node:20\nENV PORT 5050\nEXPOSE ${HTTP_PORT:-7000}\n" });
    // EXPOSE (7000) and ENV PORT (5050) disagree at the same rank: the lower port wins deterministically and the mismatch is reported.
    expect(req.risks.some((r) => r.startsWith("Port mismatch") && r.includes("7000") && r.includes("5050"))).toBe(true);
  });

  it("never picks 9229/9230/5005/5858/9222 while an application port is exposed, whatever the order", () => {
    for (const debug of [9229, 9230, 5005, 5858, 9222]) {
      const { req } = analyzeFiles({ "package.json": pkg({ express: "4" }), Dockerfile: `FROM node:20\nEXPOSE ${debug} 4000\n` });
      expect(service(req, "web").port?.value, String(debug)).toBe(4000);
    }
  });

  it("keeps a debugger port when it is the only port there is (it is still what the image exposes)", () => {
    const { req } = analyzeFiles({ Dockerfile: "FROM node:20\nEXPOSE 9229\nCMD [\"node\",\"--inspect\",\"a.js\"]\n" });
    expect(service(req, "web").port?.value).toBe(9229);
  });

  it("drops a debugger port from compose ports in favour of the app port", () => {
    const { req } = analyzeFiles({
      "package.json": pkg({ express: "4" }),
      "docker-compose.yml": "services:\n  api:\n    build: .\n    ports:\n      - \"9229:9229\"\n",
      "server.js": "const app = require('express')();\napp.listen(process.env.PORT || 3000);\n",
    });
    expect(service(req, "web").port?.value).toBe(3000);
  });

  it("an unresolvable EXPOSE $PORT is not a port", () => {
    const { req } = analyzeFiles({ "package.json": pkg({ express: "4" }), Dockerfile: "FROM node:20\nEXPOSE $PORT\n", "s.js": "require('express')().listen(process.env.PORT || 3100);\n" });
    expect(service(req, "web").port?.value).toBe(3100);
  });
});

describe("ports: JS environment fallback chains", () => {
  it("reads the literal at the end of `||` and `??` chains", () => {
    const or = analyzeFiles({ "package.json": pkg({ express: "4" }), "app.js": "const app = require('express')();\napp.set('port', process.env.PORT || process.env.OPENSHIFT_NODEJS_PORT || 8080);\napp.listen(app.get('port'));\n" });
    expect(service(or.req, "web").port?.value).toBe(8080);
    const nullish = analyzeFiles({ "package.json": pkg({ fastify: "4" }), "app.js": "const port = Number(process.env.PORT ?? process.env[\"APP_PORT\"] ?? 4100);\nrequire('fastify')().listen({ port });\n" });
    expect(service(nullish.req, "web").port?.value).toBe(4100);
  });

  it("without a literal at the end, falls back to the framework default", () => {
    const { req } = analyzeFiles({ "package.json": pkg({ express: "4" }), "app.js": "const app = require('express')();\napp.listen(process.env.PORT || process.env.OTHER_PORT);\n" });
    expect(service(req, "web").port?.value).toBe(3000);
    expect(service(req, "web").port?.confidence).toBe("low");
  });
});

/* -------------------------------- compose -------------------------------- */

describe("compose `expose:` is a listening port", () => {
  it("imports an expose-only service as web on that port (importer)", () => {
    const { manifest, report } = importCompose("services:\n  app:\n    build: .\n    command: gunicorn app.wsgi --bind 0.0.0.0:8000\n    expose:\n      - 8000\n  cron:\n    build: .\n    command: python jobs.py\n");
    expect(manifest.services.map((s) => `${s.name}:${s.kind}:${s.port ?? "-"}`).sort()).toEqual(["app:web:8000", "cron:worker:-"]);
    expect(report.mapped.find((m) => m.source === "services.app")?.note).toContain("expose");
  });

  it("prefers published ports over expose and accepts string, protocol and range forms", () => {
    expect(importCompose("services:\n  a:\n    image: x/a\n    ports: [\"8080:80\"]\n    expose: [\"9000\"]\n").manifest.services[0].port).toBe(80);
    expect(importCompose("services:\n  a:\n    image: x/a\n    expose: [\"7000/tcp\"]\n").manifest.services[0].port).toBe(7000);
    expect(importCompose("services:\n  a:\n    image: x/a\n    expose: [\"6000-6010\"]\n").manifest.services[0].port).toBe(6000);
    expect(importCompose("services:\n  a:\n    image: x/a\n    expose: [\"not-a-port\"]\n").manifest.services[0].kind).toBe("worker");
  });

  it("an expose-only gunicorn service is analysed as the web service, not a worker", () => {
    const { req } = analyzeFiles({
      "app/requirements.txt": "Django==4.2\ngunicorn==21.2\n",
      "app/manage.py": "import os\n",
      "app/Dockerfile": "FROM python:3.11\nCOPY . .\n",
      "docker-compose.yml": "services:\n  web:\n    build: ./app\n    command: gunicorn proj.wsgi:application --bind 0.0.0.0:8000\n    expose:\n      - 8000\n",
    });
    expect(req.services.map((s) => `${s.value.name}:${s.value.kind}:${s.value.port?.value ?? "-"}`)).toEqual(["app:web:8000"]);
  });

  it("a compose image tag next to `build:` is not a second, prebuilt service", () => {
    const { req } = analyzeFiles({
      "api/package.json": pkg({ express: "4" }),
      "api/Dockerfile": "FROM node:20\nEXPOSE 3000\n",
      "docker-compose.yml": "services:\n  api:\n    image: registry.example.com/api:${TAG-latest}\n    build: ./api\n    ports: [\"3000:3000\"]\n",
    });
    expect(req.services.map((s) => s.value.name)).toEqual(["api"]);
    expect(req.services[0].value.image).toBeUndefined();
  });

  it("a compose service that builds a test-only Dockerfile is not deployed", () => {
    const { req } = analyzeFiles({
      "web/package.json": pkg({ express: "4" }),
      "web/Dockerfile": "FROM node:20\nEXPOSE 3000\n",
      "web/Dockerfile.playwright": "FROM mcr.microsoft.com/playwright:v1.45.0\n",
      "docker-compose.yml": "services:\n  web:\n    build: ./web\n    ports: [\"3000:3000\"]\n  e2e:\n    build:\n      context: ./web\n      dockerfile: Dockerfile.playwright\n",
    });
    expect(req.services.map((s) => `${s.value.name}:${s.value.kind}`)).toEqual(["web:web"]);
    expect(req.unknowns.some((u) => u.includes('"e2e" runs tests'))).toBe(true);
  });
});

/* ------------------------------ Dockerfile choice ------------------------------ */

describe("Dockerfile choice", () => {
  it("prefers Dockerfile.prod over the plain Dockerfile, and the plain one over Dockerfile.dev", () => {
    const prod = analyzeFiles({ "package.json": pkg({ express: "4" }), Dockerfile: "FROM node:20\nEXPOSE 3000\n", "Dockerfile.prod": "FROM node:20\nEXPOSE 3000\n" });
    expect(prod.req.builds[0].value.dockerfile).toBe("Dockerfile.prod");
    const dev = analyzeFiles({ "package.json": pkg({ express: "4" }), Dockerfile: "FROM node:20\nEXPOSE 3000\n", "Dockerfile.dev": "FROM node:20\nEXPOSE 3000\n" });
    expect(dev.req.builds[0].value.dockerfile).toBe("Dockerfile");
  });

  it("never builds from a test-only Dockerfile, even when it is the only one", () => {
    const { req } = analyzeFiles({ "package.json": pkg({ express: "4" }, { scripts: { start: "node s.js" } }), "Dockerfile.test": "FROM node:20\nCMD [\"npm\",\"test\"]\n", "s.js": "require('express')().listen(3000);\n" });
    expect(req.builds[0].value.strategy).toBe("buildpack");
    expect(req.infrastructure.find((i) => i.value.path === "Dockerfile.test")?.value.detail).toMatch(/test-only/);
  });
});

/* ---------------------------- static-site generators --------------------------- */

describe("static-site generators: negatives", () => {
  it("an Astro app with `output: 'server'` is not a static site", () => {
    const { req } = analyzeFiles({
      "package.json": pkg({ astro: "4", "@astrojs/node": "8" }, { scripts: { build: "astro build", start: "node ./dist/server/entry.mjs" } }),
      "astro.config.mjs": "import node from '@astrojs/node';\nexport default { output: 'server', adapter: node({ mode: 'standalone' }) };\n",
    });
    expect(req.services.map((s) => s.value.kind)).toEqual(["web"]);
    expect(req.builds[0].value.strategy).toBe("buildpack");
  });

  it("a config.toml without baseURL, or a _config.yml with no Jekyll signal, is not a site", () => {
    const hugoish = analyzeFiles({ "config.toml": "[server]\nport = 8080\n", "content/readme.md": "x", "go.mod": "module x\n\ngo 1.22\n", "main.go": "package main\n\nfunc main() {}\n" });
    expect(hugoish.req.frameworks.some((f) => f.value.name === "Hugo")).toBe(false);
    const jekyllish = analyzeFiles({ "_config.yml": "name: tool\n", "requirements.txt": "flask\n", "app.py": "from flask import Flask\napp = Flask(__name__)\n" });
    expect(jekyllish.req.frameworks.some((f) => f.value.name === "Jekyll")).toBe(false);
    expect(jekyllish.req.services.map((s) => s.value.kind)).toEqual(["web"]);
  });

  it("keeps one marker per site layout directory, so a large blog costs one snapshot slot", () => {
    const posts = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`_posts/2020-01-${String(i).padStart(3, "0")}-post.md`, "---\n---\n"]));
    const snap = snapshotFromFiles({ "_config.yml": "title: x\n", ...posts });
    expect(snap.files.filter((f) => f.path.startsWith("_posts/"))).toHaveLength(1);
    expect(snap.files.find((f) => f.path.startsWith("_posts/"))!.content).toBe("");
  });
});

/* ------------------------- example-env credential heuristic ------------------------- */

describe("example env files: placeholders are not credentials, real-looking values still are", () => {
  const placeholders = [
    "your-cloudflare-api-token",
    "<your-github-client-secret>",
    "[your-shopify-store-subdomain].myshopify.com",
    "{{STRIPE_SECRET}}",
    "${API_TOKEN}",
    "xxxxxxxxxxxxxxxxxxxxxxxx",
    "changeme",
    "example",
    "placeholder",
    "dummy",
    "test",
    "********************",
    "sk-your-openai-key-here-0123456789",
    "https://example.com/hooks/abc123DEF456ghi789",
    "claude-sonnet-5-5",
    "gpt-4o",
    "@cf/baai/bge-large-en-v1.5",
    "meta-llama/llama-4-scout-17b-16e-instruct",
    "postgres://user:password@localhost:5432/app",
    "postgres://postgres:postgres@db:5432/app",
  ];
  const realistic = [
    "sk_" + "live_" + "9fQ2xLm7TzR4vBn8KwP3sY6d",
    "AKIA" + "Q7XK2M9PLR4TZW8B",
    "ghp_" + "a8F3kL9mQ2xT7vB4nW6pR1sY5zC0dE8gH3jK",
    "wJalrXUtnFEMI" + "/K7MDENG/bPxRfiCYzQ8vT2kL",
    "9b1f4c7e2a8d" + "6f3b0e5c9a1d7f4b2e8c6a0d",
    "postgres://admin:Xk9" + "vQ2mT7pL4@prod-db.cluster-abc.eu-west-1.rds.amazonaws.com/app",
  ];

  it("isPlaceholderValue says yes to stand-ins and no to real-looking credentials", () => {
    for (const v of placeholders) expect(isPlaceholderValue(v), v).toBe(true);
    for (const v of realistic) expect(isPlaceholderValue(v), v).toBe(false);
  });

  it("an example env file flags only the real-looking values", () => {
    const lines = [...placeholders.map((v, i) => `P${i}_TOKEN=${v}`), ...realistic.map((v, i) => `R${i}_SECRET=${v}`)];
    const parsed = parseEnvFile(lines.join("\n"), { example: true });
    expect(parsed.filter((a) => a.secretLike).map((a) => a.name)).toEqual(realistic.map((_, i) => `R${i}_SECRET`));
  });

  it("end to end: .env.example placeholders raise no finding; a live key in it still does", () => {
    const clean = analyzeFiles({ "package.json": pkg({ express: "4" }), ".env.example": placeholders.map((v, i) => `P${i}_TOKEN=${v}`).join("\n") });
    expect(clean.req.findings).toEqual([]);
    const leaked = analyzeFiles({ "package.json": pkg({ express: "4" }), ".env.example": `STRIPE_SECRET_KEY=${realistic[0]}\nMODEL=gpt-4o\n` });
    expect(leaked.req.findings.map((f) => f.value.code)).toEqual(["secret_in_example_env"]);
    expect(leaked.req.findings[0].value.detail).toContain("STRIPE_SECRET_KEY");
    expect(JSON.stringify(leaked.req)).not.toContain(realistic[0]);
  });

  it("a committed (non-example) .env gets no placeholder allowance", () => {
    expect(redactEnvFile("DATABASE_URL=postgres://user:password@localhost/app")).toBe("DATABASE_URL=<set:secret-like>");
    expect(redactEnvFile("DATABASE_URL=postgres://user:password@localhost/app", { example: true })).toBe("DATABASE_URL=<set>");
  });
});

/* ------------------------------------ paths ------------------------------------ */

describe("paths: unusual names are not security refusals", () => {
  it("keeps `+` paths and treats odd names on irrelevant files as irrelevant, not unsafe", () => {
    const snap = snapshotFromFiles({
      "patches/passport+0.7.0.patch": "diff\n",
      "src/c++/addon+native.js": "module.exports = 1;\n",
      "public/fonts/hacker's-font.woff": "x",
      "public/img/rock&roll!.png": "x",
      "public/img/😀.svg": "x",
      "package.json": "{}",
    });
    expect(snap.files.map((f) => f.path)).toContain("src/c++/addon+native.js");
    expect(snap.skipped?.some((s) => s.reason === "bad_path")).toBe(false);
    const { req } = analyzeFiles({ "patches/passport+0.7.0.patch": "diff\n", "public/a'b.png": "x", "package.json": "{}" });
    expect(req.risks.some((r) => r.includes("refused"))).toBe(false);
  });

  it("still refuses traversal, absolute paths, backslashes, control characters and metacharacters on files that matter", () => {
    const snap = snapshotFromFiles({ "../evil.js": "x", "/etc/x.js": "x", "a\\b.png": "x", "a\u0001b.png": "x", "bad;name.js": "x", "ok.js": "1" });
    expect(snap.files.map((f) => f.path)).toEqual(["ok.js"]);
    const count = (reason: string) => snap.skipped?.find((s) => s.reason === reason)?.count ?? 0;
    expect([count("traversal"), count("absolute_path"), count("bad_path")]).toEqual([1, 1, 3]);
  });
});

/* ---------------------------------- multi-app ---------------------------------- */

describe("multi-app repositories", () => {
  const nextApp = (dir: string) => ({ [`${dir}/package.json`]: pkg({ next: "14", react: "18" }, { scripts: { build: "next build", start: "next start" } }) });

  it("an app + worker monorepo is one system", () => {
    const { req } = analyzeFiles({
      "package.json": JSON.stringify({ name: "mono", private: true, workspaces: ["apps/*", "packages/*"] }),
      ...nextApp("apps/web"),
      "apps/worker/package.json": pkg({ bullmq: "5" }, { scripts: { start: "node worker.js" } }),
      "apps/worker/worker.js": "const { Worker } = require('bullmq');\nnew Worker('q', async () => {});\n",
      "packages/ui/package.json": JSON.stringify({ name: "@mono/ui" }),
    });
    expect(isMultiAppRepository(req)).toBe(false);
    expect(req.unknowns.some((u) => u.startsWith("This repository holds"))).toBe(false);
  });

  it("web + api + worker of different frameworks is one system, even with three roots", () => {
    const { req } = analyzeFiles({
      ...nextApp("apps/web"),
      "apps/api/package.json": pkg({ express: "4" }),
      "apps/api/server.js": "require('express')().listen(4000);\n",
      "apps/jobs/package.json": pkg({ bullmq: "5" }, { scripts: { worker: "node w.js" } }),
      "apps/jobs/w.js": "const { Worker } = require('bullmq');\nnew Worker('q', async () => {});\n",
    });
    expect(isMultiAppRepository(req)).toBe(false);
  });

  it("a collection of starter / final examples is multi-app, with exactly one 'choose one' unknown", () => {
    const { req } = analyzeFiles({ ...nextApp("lessons/01-starter"), ...nextApp("lessons/01-final"), ...nextApp("lessons/02-starter"), "lessons/02-final/package.json": pkg({ express: "4" }), "lessons/02-final/s.js": "require('express')().listen(3000);\n" });
    expect(isMultiAppRepository(req)).toBe(true);
    expect(req.unknowns.filter((u) => u.startsWith("This repository holds 4 independent apps"))).toHaveLength(1);
  });

  it("a compose stack wiring several roots is never multi-app", () => {
    const { req } = analyzeFiles({
      ...nextApp("examples-a/starter"),
      ...nextApp("examples-a/final"),
      ...nextApp("examples-a/demo"),
      "docker-compose.yml": "services:\n  starter:\n    build: ./examples-a/starter\n    ports: [\"3000:3000\"]\n",
    });
    expect(isMultiAppRepository(req)).toBe(false);
  });
});
