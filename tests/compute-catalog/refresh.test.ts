import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runComputeCatalogCli } from "../../scripts/cost/compute-catalog";
import { publishIndexedCatalog } from "@/lib/compute-catalog/indexed-store";
import { checkRefreshCoverage, refreshComputeCatalog, refreshStatus } from "@/lib/compute-catalog/refresh";
import { loadComputeCatalog } from "@/lib/compute-catalog/store";
import { COMPUTE_SCOPE_NOW, COMPUTE_SCOPE_PROJECT, writeComputeScopeFixture } from "./scope-fixture";

let directory: string, config: string, env: Record<string, string>;
const aws = { provider: "aws", regions: "all" };
const region = "us-east-1";
const now = () => COMPUTE_SCOPE_NOW;
const json = (data: unknown) => new Response(JSON.stringify(data));

/** Synthetic, one-SKU EC2 bulk responses, suitable only for offline collection tests. */
function prices(location: string) {
  return {
    products: { sample: { sku: "sample", productFamily: "Compute Instance", attributes: {
      instanceType: "m6i.xlarge", regionCode: location, vcpu: "4", memory: "16 GiB", physicalProcessor: "Intel",
      operatingSystem: "Linux", tenancy: "Shared", preInstalledSw: "NA", capacitystatus: "Used", operation: "RunInstances",
    } } },
    terms: { OnDemand: { sample: { current: { effectiveDate: "2026-11-01T00:00:00Z", priceDimensions: {
      hourly: { unit: "Hrs", beginRange: "0", endRange: "Inf", pricePerUnit: { USD: "0.1" } },
    } } } } },
  };
}
const fetcher = (regions = [region]) => vi.fn<typeof fetch>(async input => {
  const url = String(input);
  if (url.endsWith("region_index.json")) return json({ regions: Object.fromEntries(regions.map(r => [r, { currentVersionUrl: `/offers/v1.0/aws/AmazonEC2/current/${r}/index.json` }])) });
  const location = regions.find(r => url.includes("/" + r + "/"));
  if (location && url.includes("amazonaws.com")) return json(prices(location));
  return new Response("private-provider-response", { status: 403 });
});

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "zenith-refresh-"));
  config = join(directory, "config.json");
  env = writeComputeScopeFixture(directory);
  await writeFile(config, JSON.stringify({ sources: [aws] }));
});
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

describe("scheduled compute catalog publication", () => {
  it.each(["json", "sqlite"])("serves %s through the CLI and retains the version when a second provider fails", async extension => {
    const dest = join(directory, "catalog." + extension);
    const runtime = { env, now, fetch: fetcher(), write: vi.fn<(value: string) => void>() };
    await runComputeCatalogCli(["refresh", "--config", config, "--catalog", dest], runtime);
    const original = await readFile(dest);
    const active = await loadComputeCatalog(dest);
    expect(active.offers[0]?.price?.hourlyUsd).toBe("0.1");
    await runComputeCatalogCli(["status", "--catalog", dest], runtime);
    const report = JSON.parse(runtime.write.mock.calls.at(-1)![0]);
    expect(report.active.version).toBe(active.version);
    expect(report.active.regions[0]).toMatchObject({ region, offers: 1, priced: 1, offeredAndPriced: 0, priceFreshness: "fresh" });
    expect(report.lastAttempt.state).toBe("published");

    await writeFile(join(directory, "token"), "private-test-token");
    await writeFile(config, JSON.stringify({ sources: [aws, { provider: "gcp", regions: ["us-central1"], gcpProject: COMPUTE_SCOPE_PROJECT, tokenFile: "token" }] }));
    await expect(runComputeCatalogCli(["refresh", "--config", config, "--catalog", dest], runtime)).rejects.toThrow("HTTP 403");
    expect(await readFile(dest)).toEqual(original);
    const failure = await readFile(dest + ".refresh.json", "utf8");
    expect(JSON.parse(failure)).toMatchObject({ state: "failed", stage: "collecting gcp" });
    expect(failure).not.toMatch(/private-provider-response|private-test-token/);
    const stale = await refreshStatus(dest, "2026-11-30T00:00:00.000Z");
    expect(stale.active?.version).toBe(active.version);
    expect(stale.active?.regions?.[0]?.priceFreshness).toBe("stale");
  });

  it("rejects an overlapping refresh and reclaims only marked interrupted work", async () => {
    const dest = join(directory, "catalog.sqlite");
    const unrelated = join(directory, ".catalog.sqlite.refresh-ABCDEF");
    const orphan = join(directory, ".catalog.sqlite.refresh-123456");
    await mkdir(unrelated);
    await mkdir(orphan);
    await writeFile(join(orphan, ".zenith-refresh-owner"), dest);
    let signal!: () => void, release!: () => void;
    const started = new Promise<void>(done => { signal = done; });
    const paused = new Promise<void>(done => { release = done; });
    const provider = fetcher();
    const running = refreshComputeCatalog(config, dest, { env, now, fetch: async (url, init) => {
      signal(); await paused; return provider(url, init);
    } });
    try {
      await started;
      const blocked = fetcher();
      await expect(refreshComputeCatalog(config, dest, { env, now, fetch: blocked })).rejects.toThrow("already holds");
      expect(blocked).not.toHaveBeenCalled();
    } finally { release(); await running; }
    expect(await readdir(directory)).toContain(".catalog.sqlite.refresh-ABCDEF");
    expect(await readdir(directory)).not.toContain(".catalog.sqlite.refresh-123456");
    await expect(refreshComputeCatalog(config, dest, { env, now, fetch: fetcher() })).resolves.toBeDefined();
  });

  it("rejects a disappearing region and a duplicate indexed partition before replacing the active catalog", async () => {
    const dest = join(directory, "catalog.sqlite");
    const regional = await refreshComputeCatalog(config, dest, { env, now, fetch: fetcher([region, "us-west-2"]) });
    const previous = await readFile(dest);
    await expect(refreshComputeCatalog(config, dest, { env, now, fetch: fetcher() })).rejects.toThrow("retention threshold");
    const catalog = await loadComputeCatalog(dest);
    await expect(publishIndexedCatalog([catalog, catalog], dest, catalog)).rejects.toThrow(/UNIQUE/);
    expect(await readFile(dest)).toEqual(previous);
    expect(() => checkRefreshCoverage({ minimumPricedPerRegion: 2, minimumRetainedPricedFraction: 0 }, [{ provider: "aws", regions: [region] }], regional)).toThrow("floor");
  });

  it("rejects a control-file alias before locking and a missing grant before fetching", async () => {
    const alias = join(directory, "alias.sqlite");
    const original = await readFile(config);
    const fetch = fetcher();
    await symlink(config, alias);
    await expect(refreshComputeCatalog(config, alias, { env, now, fetch })).rejects.toThrow("separate");
    expect(await readFile(config)).toEqual(original);
    const dest = join(directory, "catalog.sqlite");
    await expect(refreshComputeCatalog(config, dest, { env: {}, now, fetch })).rejects.toThrow("allow read-only");
    expect(fetch).not.toHaveBeenCalled();
    expect((await refreshStatus(dest, now())).active).toBeNull();
  });
});
