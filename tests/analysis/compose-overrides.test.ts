/**
 * Multi-file compose layouts seen in real repositories (audit 2026-12-09):
 * override fragments, profile-gated jobs, test compose files and the same
 * service repeated across compose.yml / compose.deploy.yml.
 */
import { describe, expect, it } from "vitest";
import { analyzeFiles } from "./helpers";

const names = (files: Record<string, string>) => analyzeFiles(files).req.services.map((s) => s.value.name).sort();

describe("compose override handling", () => {
  it("does not invent a <name>:latest service from an override fragment with no image or build", () => {
    const { req } = analyzeFiles({
      "compose.yml": "services:\n  db:\n    image: postgres:16\n  adminer:\n    image: adminer\n    ports: ['8080:8080']\n",
      "compose.override.yml": "services:\n  db:\n    ports: ['5432:5432']\n    environment:\n      - OVERRIDE_ONLY=1\n  adminer:\n    ports: ['8080:8080']\n",
    });
    const images = req.services.map((s) => s.value.image);
    expect(images).not.toContain("db:latest");
    expect(images).not.toContain("adminer:latest");
    expect(req.services.filter((s) => s.value.name.startsWith("adminer"))).toHaveLength(1);
    expect(req.datastores.map((d) => d.value.kind)).toContain("postgres");
    expect(req.envVars.map((e) => e.value.name)).toContain("OVERRIDE_ONLY");
    expect(req.unknowns.some((u) => u.includes("override fragment"))).toBe(true);
  });

  it("treats a dev override's command as part of the base service, not a new worker", () => {
    expect(
      names({
        "package.json": JSON.stringify({ name: "api", scripts: { start: "node index.js" }, dependencies: { express: "^4" } }),
        "index.js": "require('express')().listen(process.env.PORT || 3000)\n",
        "Dockerfile": "FROM node:22\nCOPY . .\nEXPOSE 3000\nCMD [\"npm\",\"start\"]\n",
        "docker-compose.yml": "services:\n  node-app:\n    build: .\n    ports: ['3000:3000']\n",
        "docker-compose.dev.yml": "services:\n  node-app:\n    command: yarn dev -L\n",
      }).filter((n) => n.startsWith("node-app"))
    ).toHaveLength(0);
  });

  it("ignores test and CI compose files as deployment services", () => {
    const { req } = analyzeFiles({
      "docker-compose.test.yml": "services:\n  tests:\n    image: node:22\n    command: yarn test\n",
      "docker-compose.yml": "services:\n  web:\n    image: nginx:1.27\n    ports: ['80:80']\n",
    });
    expect(req.services.map((s) => s.value.name)).toEqual(["web"]);
    expect(req.infrastructure.some((i) => i.value.path === "docker-compose.test.yml")).toBe(true);
  });

  it("does not deploy a profile-gated one-shot job", () => {
    const { req } = analyzeFiles({
      "docker-compose.yml": "services:\n  web:\n    image: nginx:1.27\n    ports: ['80:80']\n  seed:\n    image: busybox\n    profiles: ['seed']\n",
    });
    expect(req.services.map((s) => s.value.name)).toEqual(["web"]);
    expect(req.unknowns.some((u) => u.includes("compose profile"))).toBe(true);
  });

  it("merges the same image service declared in two compose files", () => {
    const { req } = analyzeFiles({
      "compose.yml": "services:\n  proxy:\n    image: traefik:v3\n",
      "compose.override.yml": "services:\n  proxy:\n    image: traefik:v3\n    ports: ['80:80']\n",
    });
    const proxies = req.services.filter((s) => s.value.name.startsWith("proxy"));
    expect(proxies).toHaveLength(1);
    expect(proxies[0].value.kind).toBe("web");
    expect(proxies[0].value.port?.value).toBe(80);
  });
});
