import { hostname } from "node:os";
import { EventEmitter } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { ClientRequest, IncomingMessage } from "node:http";
import https from "node:https";
import { basename, dirname } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeLatencyPath, publishProbeSnapshot, readAudienceObservations } from "@/lib/compute-catalog/latency";
import { collectProbeSnapshot, measureRegionalTcp, ProbeConfigSchema } from "@/lib/compute-catalog/probe";
import { probeCoverage } from "@/lib/compute-catalog/probe-coverage";
import { probeRegistrationPath, publishProbeRegistration, readProbeRegistration } from "@/lib/compute-catalog/probe-registration";
import { tempDataDir } from "../_support/data-dir";

const testRoot = tempDataDir("zenith-latency-probe-");
beforeEach(() => vi.stubEnv("ZENITH_COMPUTE_LATENCY_REGISTRY_DIR", testRoot + "/registry"));
const target = { provider: "aws", region: "us-east-1", zone: "us-east-1a", targetId: "a", address: "8.8.8.8", serverName: "regional.example.org" } as const;
const scope = { workspaceId: "workspace", environmentId: "environment", audienceId: "New York", vantageId: "brooklyn" };
const config = { schemaVersion: 1, ...scope, expectedHostname: hostname(), targets: [target] };
const pause = async () => {};
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("operator regional latency collection", () => {
  it.each(["169.254.169.254", "10.1.2.3", "127.0.0.1", "::ffff:127.0.0.1", "127.1", "hostname.test", "fe80::1%eth0"])("rejects non-public destination %s before dialing", (address) => {
    expect(ProbeConfigSchema.safeParse({ ...config, targets: [{ ...target, address }] }).success).toBe(false);
  });
  it("bounds sample windows and rejects conflicting regional registrations", () => {
    expect(ProbeConfigSchema.safeParse({ ...config, samples: 99 }).success).toBe(false);
    expect(ProbeConfigSchema.safeParse({ ...config, targets: [target, { ...target, region: "us-east-2" }] }).success).toBe(false);
    expect(ProbeConfigSchema.safeParse({ ...config, targets: [{ ...target, url: "https://elsewhere.test" }] }).success).toBe(false);
  });
  it.each([
    [200, "us-east-1", "us-east-1a", true], [302, "us-east-1", "us-east-1a", false],
    [200, "us-east-2", "us-east-1a", false], [200, "us-east-1", "us-east-1b", false],
  ])("accepts only the TLS-verified target and registered location (%s, %s, %s)", async (status, region, zone, valid) => {
    const fake = new EventEmitter() as ClientRequest;
    const transport = vi.spyOn(https, "request");
    const res = { statusCode: status, headers: { "x-zenith-provider": "aws", "x-zenith-region": region,
      "x-zenith-zone": zone, "x-zenith-target": "a" }, destroy: vi.fn() } as unknown as IncomingMessage;
    transport.mockImplementation(((options: https.RequestOptions, callback: (response: IncomingMessage) => void) => {
      expect(options).toMatchObject({ hostname: target.address, servername: target.serverName, agent: false,
        port: 443, method: "HEAD", path: "/.well-known/zenith-latency", rejectUnauthorized: true, headers: { host: target.serverName } });
      fake.end = vi.fn(() => {
        const socket = new EventEmitter();
        fake.emit("socket", socket);
        socket.emit("connect");
        callback(res);
        fake.emit("close");
        return fake;
      }) as typeof fake.end;
      return fake;
    }) as typeof https.request);
    const result = measureRegionalTcp(target);
    if (valid) await expect(result).resolves.toBeGreaterThanOrEqual(0);
    else await expect(result).rejects.toThrow(/unverified/i);
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("publishes the nearest-rank p95 from all samples and withdraws previous windows after a failure", async () => {
    await publishProbeRegistration(config);
    let i = 0;
    const success = await collectProbeSnapshot(config, async () => ++i, pause);
    expect(success.failedTargets).toEqual([]);
    expect(success.snapshot.observations[0]).toMatchObject({ sampleCount: 100, valueMs: 95 });
    await publishProbeSnapshot(success.snapshot);
    expect(await readAudienceObservations(scope)).toEqual([expect.objectContaining({
      metric: "tcp_connect_p95_ms", valueMs: 95, source: "tcp-connect/brooklyn/a/aws/us-east-1/us-east-1a",
    })]);
    const failed = await collectProbeSnapshot(config, async () => { throw new Error("certificate mismatch"); }, pause);
    expect(failed.failedTargets).toEqual(["a"]);
    expect(failed.snapshot.failedWindows).toMatchObject([{ targetId: "a", sampleCount: 0, reason: "connection_or_tls" }]);
    await publishProbeSnapshot(failed.snapshot);
    expect(await readAudienceObservations(scope)).toEqual([]);
  });
  it("binds a snapshot to its authenticated scope and treats missing files as absent evidence", async () => {
    const { snapshot } = await collectProbeSnapshot(config, async () => 8, pause);
    await publishProbeSnapshot(snapshot);
    const foreign = { ...scope, workspaceId: "../foreign" };
    expect(await readAudienceObservations(foreign)).toEqual([]);
    const path = computeLatencyPath(foreign);
    expect(basename(path)).toMatch(/^[a-f0-9]{64}\.json$/);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, await readFile(computeLatencyPath(scope)));
    await expect(readAudienceObservations(foreign)).rejects.toThrow(/scope mismatch/i);
  });
});

describe("registered production latency coverage", () => {
  const expected = ProbeConfigSchema.parse(config);
  const locations = [{ provider: "aws" as const, regions: [target.region, "us-west-2"], offerCount: 0, pricedOfferCount: 0,
    scope: "imported_snapshots" as const, warnings: [] }];

  it("refuses to measure on a worker outside its assigned audience", async () => {
    const dial = vi.fn();
    await expect(collectProbeSnapshot({ ...config, expectedHostname: "different-audience.invalid" }, dial, pause)).rejects.toThrow(/hostname/);
    expect(dial).not.toHaveBeenCalled();
    await expect(publishProbeRegistration({ ...config, expectedHostname: undefined })).rejects.toThrow(/expectedHostname/);
  });

  it("reports fresh, unregistered, stale, future and partial windows without assigning a guessed p95", async () => {
    const { snapshot } = await collectProbeSnapshot(config, async () => 8, pause);
    const at = Date.parse(snapshot.observations[0]!.observedAt);
    const report = (when: number) => probeCoverage(expected, expected, snapshot, locations, new Date(when), 1);
    expect(report(at)).toMatchObject({ complete: false, fresh: 1, excluded: 1, regions: [
      { state: "fresh", observedAt: new Date(at).toISOString(), sampleCount: 100, measuredP95Ms: 8 },
      { state: "unregistered", region: "us-west-2" },
    ] });
    expect(report(at + 60_000).fresh).toBe(1);
    expect(report(at + 60_001).regions[0]).toMatchObject({ state: "stale", sampleCount: 100 });
    expect(report(at + 60_001).regions[0]).not.toHaveProperty("measuredP95Ms");
    expect(report(at - 1).regions[0]?.state).toBe("future");
    let count = 0;
    const partial = await collectProbeSnapshot(config, async () => { if (++count === 70) throw Error(); return 3; }, pause);
    expect(probeCoverage(expected, expected, partial.snapshot, locations, new Date(), 60).regions[0]).toMatchObject({ state: "incomplete", sampleCount: 69 });
    expect(probeCoverage(expected, expected, undefined, locations, new Date()).regions[0]?.state).toBe("missing");
  });

  it("withdraws a previous window when the endpoint, origin or sample requirement changes", async () => {
    const { snapshot } = await collectProbeSnapshot(config, async () => 7, pause);
    await publishProbeSnapshot(snapshot);
    for (const change of [{ expectedHostname: "other.invalid" }, { vantageId: "other" },
      { targets: [{ ...target, address: "8.8.4.4" }] }, { samples: 101 }]) {
      const updated = { ...config, ...change };
      await publishProbeRegistration(updated);
      expect(await readAudienceObservations(scope)).toEqual([]);
      expect(probeCoverage(ProbeConfigSchema.parse(updated), await readProbeRegistration(scope), snapshot, locations, new Date()).regions[0]?.state).toBe(
        "samples" in change ? "incomplete" : "registration_mismatch");
    }
    expect(probeCoverage(expected, undefined, snapshot, locations, new Date()).fresh).toBe(0);
    expect(probeCoverage(expected, { ...expected, targets: [{ ...target, serverName: "rotated.example.org" }] }, snapshot, locations, new Date()).fresh).toBe(0);
    await publishProbeRegistration(config);
    expect(await readAudienceObservations(scope)).toHaveLength(1);
    const legacy = { ...snapshot, workerHostname: undefined };
    await publishProbeSnapshot(legacy);
    expect(await readAudienceObservations(scope)).toEqual([]);
  });

  it("validates registration ownership independently of a scoped observation", async () => {
    await publishProbeRegistration(config);
    const foreign = { ...scope, environmentId: "other" };
    await writeFile(probeRegistrationPath(foreign), await readFile(probeRegistrationPath(scope)));
    await expect(readProbeRegistration(foreign)).rejects.toThrow(/scope/);
  });
});

it("reports an empty registry as unproven and excludes a registered worker with no window through the production CLI", async () => {
  const { spawnSync } = await import("node:child_process");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "probe-coverage-cli-"));
  const env = { ...process.env, ZENITH_COMPUTE_LATENCY_REGISTRY_DIR: join(dir, "registrations"), ZENITH_COMPUTE_LATENCY_DIR: join(dir, "spool") };
  const exec = (...argv: string[]) => spawnSync(process.execPath, ["--import", "tsx", "scripts/cost/compute-latency.ts", ...argv], { env, encoding: "utf8" });
  try {
    const initial = exec("status", "--all-registered");
    expect(initial.status).toBe(2);
    expect(JSON.parse(initial.stdout)).toMatchObject({ kind: "registry_summary", audiences: 0, complete: false });
    const path = join(dir, "intended-worker.json");
    await writeFile(path, JSON.stringify(config));
    expect(exec("check", "--config", path).status).toBe(0);
    expect(exec("register", "--config", path).status).toBe(0);
    const status = exec("status", "--all-registered");
    expect(status.status).toBe(2);
    const [audience, summary] = status.stdout.trim().split("\n").map(line => JSON.parse(line));
    expect(audience).toMatchObject({ audienceId: scope.audienceId, complete: false, regions: [{ state: "missing" }] });
    expect(summary).toMatchObject({ audiences: 1, fresh: 0, excluded: 1 });
    expect(exec("status", "--max-age-minutes", "0", "--all-registered").status).toBe(1);
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 30_000);
