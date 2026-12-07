import { awsOffering } from "./offering-fixture";
import { describe, expect, it, vi } from "vitest";
import type { AvailabilityZone, SpotPrice } from "@aws-sdk/client-ec2";
import { captureAwsSpot } from "../../scripts/cost/spot-prices";
import { PriceBookSchema, indexBook, scenarioQuote } from "@/lib/compute-catalog/price-book";
import type { ComputeOffer } from "@/lib/compute-catalog/types";
import { tempDataDir } from "../_support/data-dir";
import { COMPUTE_SCOPE_NOW, syntheticAwsIdentity, writeComputeScopeFixture } from "./scope-fixture";

const now = () => COMPUTE_SCOPE_NOW;
const env = writeComputeScopeFixture(tempDataDir("zenith-spot-"));
const region = "us-east-1";
const zone = "use1-az1";
const name = "us-east-1d";
const machine = "m6i.xlarge";
const offer: ComputeOffer = { provider: "aws", region, zone, id: "m6i", instanceType: machine, vcpus: 4, memoryMiB: 16384,
  operatingSystem: "linux", tenancy: "shared", purchaseModel: "on_demand", architecture: "x86_64", cpuMode: "sustained", offeringState: "offered",
  offeringSource: awsOffering(region, COMPUTE_SCOPE_NOW), price: null, specSource: { kind: "aws_instance_types", url: "https://example.test/inventory", retrievedAt: COMPUTE_SCOPE_NOW }, warnings: [] };
const catalog = [{ region, offers: [offer, { ...offer, zone: "use1-az2", id: "restricted", offeringState: "catalog_only" as const }] }];
function row(extra: Partial<SpotPrice> = {}): SpotPrice {
  return { InstanceType: machine, AvailabilityZone: name, ProductDescription: "Linux/UNIX", SpotPrice: "0.052300",
    Timestamp: new Date("2026-11-26T20:00:00.000Z"), ...extra };
}
const zones = async (): Promise<AvailabilityZone[]> => [{ ZoneName: name, ZoneId: zone, State: "available", RegionName: region },
  { ZoneName: "us-east-1b", ZoneId: "use1-az2", State: "available", RegionName: region }];
function readerFor(first: SpotPrice[], rest: SpotPrice[] = []) {
  const history = vi.fn(async (_from: Date, _to: Date, token?: string) => ({
    SpotPriceHistory: token ? rest : first, NextToken: !token && rest.length ? "next" : undefined,
  }));
  const handle = { zones, history, close: vi.fn() };
  return { reader: vi.fn(() => handle), ...handle };
}
describe("AWS zonal Spot rate collection", () => {
  it("resolves the account-specific zone name to its stable ID and joins the latest native rate across pages", async () => {
    const transport = readerFor([row(), row({ProductDescription: "Windows", SpotPrice: "0.001"}), row({AvailabilityZone: "us-east-1b"})], [
      row({AvailabilityZoneId: zone, SpotPrice: "0.067800", Timestamp: new Date("2026-11-26T23:59:00Z")}),
      row({InstanceType: "t2.micro", SpotPrice: "0.001"}),
    ]);
    const options = await captureAwsSpot(catalog, [region], { env, now, identity: syntheticAwsIdentity, reader: transport.reader });
    expect(transport.reader).toHaveBeenCalledWith(region, (await syntheticAwsIdentity()).credentials);
    expect(transport.history.mock.calls[0]).toEqual([new Date("2026-11-26T23:59:00Z"), new Date(COMPUTE_SCOPE_NOW), undefined]);
    expect(transport.close).toHaveBeenCalledOnce();
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({ model: "spot", instanceType: machine, zone, hourlyUsd: "0.067800", retrievedAt: COMPUTE_SCOPE_NOW,
      effectiveAt: "2026-11-26T23:59:00.000Z", expiresAt: "2026-11-27T00:10:00.000Z" });
    const book = PriceBookSchema.parse({ version: 1, workspaceId: "w", environmentId: "e", options, charges: [] });
    const scenario = { models: ["spot" as const], allowInterruptions: true, maxCommitmentMonths: 0, monthlyUsage: [] };
    expect(scenarioQuote(offer, scenario, indexBook(book, Date.parse(COMPUTE_SCOPE_NOW), 24), 100, 1, false)?.monthlyComputeUsd).toBe("6.78");
    expect(scenarioQuote(offer, scenario, indexBook(book, Date.parse(options[0]!.expiresAt), 24), 100, 1, false)).toBeNull();
  });
  it("skips stale inventory before contacting AWS", async () => {
    const transport = readerFor([row()]);
    const stale = [{ region, offers: [{ ...offer, specSource: { ...offer.specSource, retrievedAt: "2026-11-25T00:00:00Z" } }] }];
    expect(await captureAwsSpot(stale, [region], { env, now, identity: syntheticAwsIdentity, reader: transport.reader })).toEqual([]);
    const oldZone = [{ region, offers: [{ ...offer, offeringSource: awsOffering(region, "2026-11-25T00:00:00Z") }] }];
    expect(await captureAwsSpot(oldZone, [region], { env, now, identity: syntheticAwsIdentity, reader: transport.reader })).toEqual([]);
    expect(transport.reader).not.toHaveBeenCalled();
  });
  it("skips ambiguous latest prices without substituting an earlier price", async () => {
    const transport = readerFor([row(), row({SpotPrice: "0.900"}), row({Timestamp: new Date("2026-11-25T22:00:00Z")})]);
    expect(await captureAwsSpot(catalog, [region], { env, now, identity: syntheticAwsIdentity, reader: transport.reader })).toEqual([]);
  });
  it("rejects conflicting zone identities and malformed latest prices", async () => {
    for (const bad of [row({AvailabilityZoneId: "use1-az2"}), row({SpotPrice: "-1"}), row({Timestamp: new Date("2026-11-27T01:00:00Z")})]) {
      const transport = readerFor([bad]);
      await expect(captureAwsSpot(catalog, [region], { env, now, identity: syntheticAwsIdentity, reader: transport.reader })).rejects.toThrow();
      expect(transport.close).toHaveBeenCalledOnce();
    }
  });
  it("refuses a repeated continuation token before releasing a partial window", async () => {
    const transport = readerFor([]);
    transport.history.mockResolvedValue({ SpotPriceHistory: [row()], NextToken: "one" });
    await expect(captureAwsSpot(catalog, [region], {env, now, identity: syntheticAwsIdentity, reader: transport.reader})).rejects.toThrow(/repeated/);
    expect(transport.close).toHaveBeenCalledOnce();
  });
  it("refuses unapproved regions, missing network opt-in, or the wrong authenticated account before reading EC2", async () => {
    const transport = readerFor([]);
    const identity = vi.fn(syntheticAwsIdentity);
    for (const params of [{regions: [region], env: {}}, {regions: ["eu-west-1"], env}]) {
      await expect(captureAwsSpot(catalog, params.regions, {env: params.env, now, identity, reader: transport.reader})).rejects.toThrow();
    }
    expect(identity).not.toHaveBeenCalled();
    await expect(captureAwsSpot(catalog, [region], {env, now, reader: transport.reader,
      identity: async () => ({ ...await syntheticAwsIdentity(), accountId: "999999999999" })})).rejects.toThrow(/account/);
    expect(transport.reader).not.toHaveBeenCalled();
  });
});
