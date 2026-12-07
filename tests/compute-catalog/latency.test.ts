import { EventEmitter } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { ClientRequest, IncomingMessage } from "node:http";
import https from "node:https";
import { basename, dirname } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeLatencyPath, publishProbeSnapshot, readAudienceObservations } from "@/lib/compute-catalog/latency";
import { collectProbeSnapshot, measureRegionalTcp, ProbeConfigSchema } from "@/lib/compute-catalog/probe";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-latency-probe-");
const target = { provider: "aws", region: "us-east-1", zone: "us-east-1a", targetId: "a", address: "8.8.8.8", serverName: "regional.example.org" } as const;
const scope = { workspaceId: "workspace", environmentId: "environment", audienceId: "New York", vantageId: "brooklyn" };
const config = { schemaVersion: 1, ...scope, targets: [target] };
const pause = async () => {};
afterEach(() => vi.restoreAllMocks());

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
