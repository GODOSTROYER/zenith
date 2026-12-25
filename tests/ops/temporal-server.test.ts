/** Static rules of the dedicated Temporal server, and the scripts' refusals. The live proof is scripts/ops/temporal-rehearsal.sh. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { load } from "js-yaml";
import { afterAll, describe, expect, it } from "vitest";

const root = process.cwd();
const read = (file: string): string => fs.readFileSync(path.join(root, file), "utf8");
interface Service { image: string; ports?: unknown; restart?: string; read_only?: boolean; cap_drop?: string[]; user?: string; mem_limit?: string; cpus?: number; pids_limit?: number; networks: string[]; profiles?: string[] }
const compose = load(read("deploy/temporal/compose.yml"), { merge: true } as never) as { services: Record<string, Service>; networks: Record<string, { internal?: boolean }> };
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "zenith-temporal-"));
afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));
const run = (script: string, args: string[], env: Record<string, string> = {}) =>
  spawnSync("bash", [path.join(root, "deploy/temporal", script), ...args], { encoding: "utf8", env: { PATH: process.env.PATH!, NODE_ENV: "test", ...env } });

describe("dedicated Temporal composition", () => {
  it("publishes no port and keeps both networks internal", () => {
    for (const service of Object.values(compose.services)) expect(service.ports).toBeUndefined();
    expect(Object.values(compose.networks).map(network => network.internal)).toEqual([true, true]);
    expect(compose.services.postgres.networks).toEqual(["database"]);
  });
  it("pins every image, restricts every container and restarts only the two servers", () => {
    for (const [name, service] of Object.entries(compose.services)) {
      expect(service.image, name).toMatch(/@sha256:[a-f0-9]{64}$/);
      expect(service, name).toMatchObject({ read_only: true, cap_drop: ["ALL"], user: expect.stringMatching(/^[1-9]\d*:/), mem_limit: expect.any(String), cpus: expect.any(Number), pids_limit: expect.any(Number) });
      const server = ["postgres", "temporal"].includes(name);
      expect(service.restart, name).toBe(server ? "unless-stopped" : "no");
      expect(!!service.profiles, name).toBe(!server);
    }
  });
  it("uses one Temporal version for the server and its tools", () => {
    const versions = Object.values(compose.services).map(service => /^temporalio\/[a-z-]+:([\d.]+)@/.exec(service.image)?.[1]).filter(Boolean);
    expect(new Set(versions).size).toBe(1);
  });
  it("requires client certificates on both listeners and reloads them", () => {
    const server = read("deploy/temporal/server.yaml");
    expect(server.match(/requireClientAuth: true/g)).toHaveLength(1); // one shared block for internode and frontend
    expect(server).toMatch(/internode: &tls[\s\S]*frontend: \*tls/);
    expect(server).toContain("refreshInterval: 1m");
    expect(server).toContain('password: {{ env "SQL_PASSWORD" | quote }}');
  });
});

describe("operator scripts refuse unsafe settings before touching Docker", () => {
  const dir = path.join(temp, "private");
  it.each([
    ["no private directory", {}, "absolute path"],
    ["a relative directory", { ZENITH_TEMPORAL_PRIVATE_DIR: "private" }, "absolute path"],
    ["a directory in the repository", { ZENITH_TEMPORAL_PRIVATE_DIR: path.join(root, "private") }, "outside the repository"],
    ["unbounded retention", { ZENITH_TEMPORAL_PRIVATE_DIR: dir, ZENITH_TEMPORAL_RETENTION: "0" }, "24h to 720h"],
    ["long retention", { ZENITH_TEMPORAL_PRIVATE_DIR: dir, ZENITH_TEMPORAL_RETENTION: "721h" }, "24h to 720h"],
    ["the default namespace", { ZENITH_TEMPORAL_PRIVATE_DIR: dir, ZENITH_TEMPORAL_NAMESPACE: "default" }, "dedicated namespace"],
  ])("%s", (_name, env, message) => {
    const result = run("temporal.sh", ["up"], env as unknown as Record<string, string>);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
  });
  it("issues a certificate from a throwaway CA and keeps no CA key", () => {
    const out = path.join(temp, "untrusted");
    expect(run("certs.sh", ["untrusted", out]).status).toBe(0);
    expect(fs.readdirSync(out).sort()).toEqual(["ca.crt", "client.crt", "client.key"]);
    expect(fs.statSync(path.join(out, "client.key")).mode & 0o077).toBe(0);
  });
});

it("the access check passes its own tests", () => {
  const result = spawnSync(process.execPath, ["--test", "scripts/ops/temporal-check.test.mjs"], { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH!, NODE_ENV: "test" } });
  expect(result.status, result.stdout).toBe(0);
}, 60_000);
