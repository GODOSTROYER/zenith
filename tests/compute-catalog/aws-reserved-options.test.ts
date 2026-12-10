import { awsOffering } from "./offering-fixture";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { exportAwsReservedOptions } from "../../scripts/cost/aws-reserved-options";
import { publishTariffs } from "../../scripts/cost/service-prices/database";
import type { Tariff } from "../../scripts/cost/service-prices/native";
import { PriceBookSchema, indexBook, scenarioQuote } from "@/lib/compute-catalog/price-book";
import { saveComputeCatalog } from "@/lib/compute-catalog/store";
import type { ComputeOffer, SourceEvidence } from "@/lib/compute-catalog/types";

const asOf = "2026-12-05T12:00:00.000Z", region = "us-east-1", sku = "76SYQ5S6SHTVH6CA", term = "VJWZNREJX2", machine = "m7i.large";
const source = "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/20261205120000/index.csv";
const spec: SourceEvidence = { kind: "aws_instance_types", url: "https://ec2.us-east-1.amazonaws.com/?Action=DescribeInstanceTypes", retrievedAt: asOf };
const price: SourceEvidence = { kind: "aws_ec2_prices", url: "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/us-east-1/index.json", retrievedAt: asOf };
const base: ComputeOffer = { id: "native", provider: "aws", instanceType: machine, region, zone: "use1-az1",
  vcpus: 2, memoryMiB: 8192, architecture: "x86_64", cpuMode: "sustained", operatingSystem: "linux", tenancy: "shared", purchaseModel: "on_demand",
  price: { hourlyUsd: "0.1", source: price, nativeSku: sku }, specSource: spec, offeringSource: awsOffering(region, asOf), offeringState: "offered", warnings: [] };
let dir: string, rates: string, catalog: string, options: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "zenith-reserved-"));
  rates = join(dir, "ec2.sqlite"); catalog = join(dir, "hardware.sqlite"); options = join(dir, "options.json");
  const staleOffering = awsOffering(region, "2026-11-20T12:00:00Z");
  const offers = [base, { ...base, id: "old-offering", zone: "use1-az5", offeringSource: staleOffering }, { ...base, id: "local", zone: "us-east-1-atl-1a" }, { ...base, id: "wavelength", zone: "use1-wl1-bos1-wlz-1" },
    { ...base, id: "catalog-only", zone: "use1-az2", offeringState: "catalog_only" as const }];
  await saveComputeCatalog({ schemaVersion: 1, version: "fixture", generatedAt: asOf, sources: [spec, price, base.offeringSource!, staleOffering], offers,
    coverage: [{provider: "aws", regions: [region], offerCount: offers.length, pricedOfferCount: offers.length, scope: "imported_snapshots", warnings: []}], warnings: [] }, catalog);
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
type Row = Record<string, string>;
function dimensions(changes: Row = {}): Row[] {
  const product = { SKU: sku, OfferTermCode: term, TermType: "Reserved", EffectiveDate: "2026-11-14", Currency: "USD",
    LeaseContractLength: "1yr", PurchaseOption: "All Upfront", OfferingClass: "convertible", "Product Family": "Compute Instance",
    serviceCode: "AmazonEC2", "Region Code": region, "Location Type": "AWS Region", "Instance Type": machine,
    "Operating System": "Linux", "License Model": "No License required", Tenancy: "Shared", "Pre Installed S/W": "NA", CapacityStatus: "Used", operation: "RunInstances", RelatedTo: "" };
  return [{ ...product, RateCode: sku + "." + term + ".2TG2D8R56U", Unit: "Quantity", PriceDescription: "Upfront Fee", PricePerUnit: "605", StartingRange: "", EndingRange: "", ...changes },
    { ...product, RateCode: sku + "." + term + ".6YS6EN2CT7", Unit: "Hrs", PriceDescription: "Reserved instance applied", PricePerUnit: "0.0000000000", StartingRange: "0", EndingRange: "Inf", ...changes }];
}
async function publish(items: Row[], retrievedAt = asOf, url = source) {
  async function* stream(): AsyncGenerator<Tariff> {
    for (const native of items) yield { service: "AmazonEC2", sku: native.SKU, regions: [region], source: url, retrievedAt, native };
  }
  await publishTariffs(rates, "aws", "AmazonEC2", stream());
}
describe("native AWS EC2 All Upfront Reserved Instances", () => {
  it("pairs positive upfront and explicit zero hourly dimensions only in the matching ordinary AZ", async () => {
    await publish(dimensions());
    await exportAwsReservedOptions(rates, catalog, options, asOf);
    const rows = JSON.parse(await readFile(options, "utf8"));
    expect(rows).toEqual([expect.objectContaining({ provider: "aws", model: "commitment", region, zone: "use1-az1", id: sku + "." + term + ".convertible",
      upfrontUsd: "605", recurringMonthlyUsd: "0", months: 12, source: source + "#" + sku + "." + term, effectiveAt: "2026-11-14T00:00:00.000Z" })]);
    const book = PriceBookSchema.parse({ version: 1, workspaceId: "w", environmentId: "e", options: rows, charges: [] });
    const index = indexBook(book, Date.parse(asOf), 24);
    const scenario = { models: ["commitment" as const], maxCommitmentMonths: 12, allowInterruptions: false, monthlyUsage: [] };
    expect(scenarioQuote(base, scenario, index, 10, 2, true)?.term).toMatchObject({ upfrontUsd: "1210", totalObligationUsd: "1210" });
    expect(scenarioQuote({ ...base, zone: "us-east-1-atl-1a" }, scenario, index, 10, 2, true)).toBeNull();
  });
  const incompatibleTerms: Row[] = [
    { "Operating System": "Windows" }, { Tenancy: "Dedicated" }, { "Pre Installed S/W": "SQL Std" }, { "Location Type": "AWS Local Zone" },
    { Currency: "EUR" }, { RelatedTo: "OTHERPRODUCT" }, { PurchaseOption: "Partial Upfront" }, { PurchaseOption: "No Upfront" },
    { operation: "RunInstances:0200" }, { "Instance Type": "m7i.xlarge" }, { EffectiveDate: "2026-12-06T00:00:00Z" },
  ];
  it.each(incompatibleTerms)("excludes unverified or incompatible terms %j", async (patch) => {
    await publish(dimensions(patch));
    expect((await exportAwsReservedOptions(rates, catalog, options, asOf)).options).toBe(0);
  });
  it("does not reuse a previous price when the current term is incomplete, tiered, duplicated, or charges hourly", async () => {
    const [upfront, hours] = dimensions();
    const earlier = dimensions({ EffectiveDate: "2026-10-01" });
    for (const current of [[upfront!], [hours!], [upfront!, hours!, { ...upfront!, PricePerUnit: "30" }], [upfront!, { ...hours!, EndingRange: "10" }], [upfront!, { ...hours!, PricePerUnit: "0.09" }]]) {
      await publish([...earlier, ...current]);
      expect((await exportAwsReservedOptions(rates, catalog, options, asOf)).options).toBe(0);
    }
  });
  it("rejects untrusted origin and output aliases, and excludes stale windows", async () => {
    await publish(dimensions(), "2026-12-01T12:00:00Z");
    expect((await exportAwsReservedOptions(rates, catalog, options, asOf)).options).toBe(0);
    await publish(dimensions(), asOf, "https://untrusted.example/prices.csv");
    await expect(exportAwsReservedOptions(rates, catalog, options, asOf)).rejects.toThrow(/source/i);
    await expect(exportAwsReservedOptions(rates, catalog, rates, asOf)).rejects.toThrow(/separate/);
  });
});
