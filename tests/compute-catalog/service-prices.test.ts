import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collectTariffs, type Tariff } from "../../scripts/cost/service-prices/native";
import { publishTariffs, queryTariffs } from "../../scripts/cost/service-prices/database";
import { bindCharges } from "../../scripts/cost/service-prices/bind";

const now = () => "2026-12-06T12:00:00Z";
let dir: string, db: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "zenith-tariffs-")); db = join(dir, "prices.db"); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
const json = (obj: unknown) => Response.json(obj);
const azureMeter = { skuId: "sku", meterId: "m", serviceId: "svc", armRegionName: "eastus", type: "Consumption", unitOfMeasure: "10 GB", tierMinimumUnits: 0, effectiveStartDate: "2026-11-01T00:00:00Z", currencyCode: "USD", retailPrice: 1.25 };
describe("native service rate collection", () => {
  it("streams AWS service files including quoted multiline fields and binds contiguous USD tiers", async () => {
    const csv = 'FormatVersion,v1.0\n"SKU","TermType","OfferTermCode","StartingRange","EndingRange","Unit","PricePerUnit","Currency","EffectiveDate","Region Code","Description"\nS,OnDemand,TERM,0,100,GB,0.25,USD,2026-10-01,us-east-1,"tier one,\nwith detail"\nS,OnDemand,TERM,100,Inf,GB,0.1,USD,2026-10-01,us-east-1,tier two\n';
    const request = async (url: RequestInfo | URL) => String(url).endsWith("index.csv") ? new Response(csv) : json({ offers: { Demo: { currentVersionUrl: "/offers/v1.0/aws/Demo/current/index.json" } } });
    await publishTariffs(db, "aws", "Demo", collectTariffs({ provider: "aws", service: "Demo" }, request, now));
    expect(queryTariffs(db, { region: "us-east-1", sku: "S", limit: 1 })).toMatchObject({ nextAfterId: 1, rows: [{ native: { Description: "tier one,\nwith detail" } }] });
    expect(bindCharges([{ db, provider: "aws", region: "us-east-1", sku: "S", service: "Demo", key: "transfer", unit: "GB", offerTermCode: "TERM" }])[0]?.tiers).toEqual([{ from: "0", unitUsd: "0.25" }, { from: "100", unitUsd: "0.1" }]);
  });
  it("pages Azure safely and preserves the prior published snapshot when a continuation is invalid", async () => {
    let page = 0;
    const pages = async () => ++page === 1 ? json({ Items: [azureMeter], NextPageLink: "https://prices.azure.com:443/api/retail/prices?$skip=1" }) : json({ Items: [{ ...azureMeter, tierMinimumUnits: 10, retailPrice: 1 }], NextPageLink: null });
    await publishTariffs(db, "azure", undefined, collectTariffs({ provider: "azure" }, pages, now));
    expect(bindCharges([{ db, provider: "azure", service: "svc", region: "eastus", sku: "sku", meterId: "m", key: "egress", unit: "10 GB", usageUnit: "GB", nativeUnitsPerUsageUnit: "0.1" }])[0]).toMatchObject({ unit: "GB", billing: { unit: "10 GB", unitsPerInputUnit: "0.1" }, tiers: [{ from: "0", unitUsd: "1.25" }, { from: "10", unitUsd: "1" }] });
    const fail = async () => json({ Items: [azureMeter], NextPageLink: "https://invalid.example/api/retail/prices" });
    await expect(publishTariffs(db, "azure", undefined, collectTariffs({ provider: "azure" }, fail, now))).rejects.toThrow("pagination URL");
    expect(queryTariffs(db, {}).snapshot?.rate_count).toBe(2);
  });
  it("enumerates GCP services and SKU pages, checks currency and preserves nanos", async () => {
    const sku = { skuId: "K", serviceRegions: ["r"], pricingInfo: [{ effectiveTime: "2026-09-01T00:00:00Z", pricingExpression: { usageUnit: "GiBy", tieredRates: [{ startUsageAmount: 0, unitPrice: { currencyCode: "USD", units: "0", nanos: 123456789 } }] } }] };
    const calls: string[] = [];
    const request = async (url: RequestInfo | URL, opts?: RequestInit) => {
      calls.push(String(url)); expect(new Headers(opts?.headers).get("x-goog-user-project")).toBe("project");
      return String(url).includes("/skus?") ? json({ skus: [sku] }) : json({ services: [{ serviceId: "S", displayName: "Storage" }] });
    };
    await publishTariffs(db, "gcp", undefined, collectTariffs({ provider: "gcp", gcpProject: "project", gcpToken: "test" }, request, now));
    expect(calls).toHaveLength(2);
    expect(bindCharges([{ db, provider: "gcp", region: "r", service: "S", sku: "K", key: "storage", unit: "GiBy" }])[0]?.tiers[0]?.unitUsd).toBe("0.123456789");
    async function* empty(): AsyncGenerator<Tariff> { return; }
    await expect(publishTariffs(db, "gcp", undefined, empty())).rejects.toThrow("no rows");
    expect(queryTariffs(db, {}).rows).toHaveLength(1);
  });
  it("follows deduplicated Savings Plan regional indexes and preserves discounted SKU dimensions without an automatic charge", async () => {
    const index = "/savingsPlan/v1.0/aws/AWSComputeSavingsPlan/current/region_index.json";
    const region = "/savingsPlan/v1.0/aws/AWSComputeSavingsPlan/20261204233339/us-west-2/index.json";
    const csv = "FormatVersion,v1.0\nSKU,RateCode,Unit,EffectiveDate,DiscountedRate,Currency,DiscountedSKU,DiscountedServiceCode,DiscountedRegionCode,PurchaseOption,LeaseContractLength\nPLAN,PLAN.RATE,Hrs,2026-01-01,0.044,USD,NATIVE,AmazonEC2,us-west-2,All Upfront,3";
    const calls: string[] = [];
    const fetcher = async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname; calls.push(path);
      if (path === "/offers/v1.0/aws/index.json") return json({ offers: { AmazonEC2: { currentSavingsPlanIndexUrl: index }, AmazonECS: { currentSavingsPlanIndexUrl: index } } });
      if (path === index) return json({ regions: [{ regionCode: "us-west-2", versionUrl: region }] });
      if (path === region.replace(".json", ".csv")) return new Response(csv);
      throw Error("Unexpected URL.");
    };
    await publishTariffs(db, "aws", "AWSComputeSavingsPlan", collectTariffs({ provider: "aws", service: "AWSComputeSavingsPlan" }, fetcher, now));
    expect(queryTariffs(db, { sku: "PLAN", region: "us-west-2" }).rows[0]?.native).toMatchObject({ DiscountedRate: "0.044", DiscountedSKU: "NATIVE", PurchaseOption: "All Upfront" });
    expect(calls).toHaveLength(3);
    expect(() => bindCharges([{ db, provider: "aws", service: "AWSComputeSavingsPlan", sku: "PLAN", region: "us-west-2", key: "vm", unit: "Hrs" }])).toThrow(/No matching/);
  });

  it("binds directional AWS data transfer to its exact origin and destination", async () => {
    const csv = "SKU,OfferTermCode,TermType,EffectiveDate,StartingRange,EndingRange,Unit,PricePerUnit,Currency,Region Code,From Region Code,To Region Code\nTRANSFER,JRT,OnDemand,2026-01-01,0,Inf,GB,0.02,USD,,us-west-2,us-east-1";
    const request = async (input: RequestInfo | URL) => String(input).endsWith("index.csv") ? new Response(csv) : json({ offers: { AWSDataTransfer: { currentVersionUrl: "/offers/v1.0/aws/AWSDataTransfer/current/index.json" } } });
    await publishTariffs(db, "aws", "AWSDataTransfer", collectTariffs({ provider: "aws", service: "AWSDataTransfer" }, request, now));
    const b = { db, provider: "aws", service: "AWSDataTransfer", region: "us-west-2", sku: "TRANSFER", key: "network", unit: "GB", offerTermCode: "JRT" };
    expect(queryTariffs(db, { region: "us-east-1" }).rows).toHaveLength(0);
    expect(() => bindCharges([b])).toThrow(/No matching/);
    expect(bindCharges([{ ...b, destination: "us-east-1" }])[0]?.tiers[0]?.unitUsd).toBe("0.02");
  });

  it("uses verified global GCP geography only through explicit global bindings, and honors the latest meter unit", async () => {
    const p = (unit: string, effectiveTime: string) => ({ effectiveTime, pricingExpression: { usageUnit: unit, tieredRates: [{ unitPrice: { currencyCode: "USD", nanos: 10_000_000 } }] } });
    const base = { skuId: "GLOBAL", geoTaxonomy: { type: "GLOBAL", regions: [] }, pricingInfo: [p("GBy", "2026-01-01"), p("GiBy", "2026-11-01"), p("Other", "2027-01-01")] };
    const fetcher = async (url: RequestInfo | URL) => String(url).includes("/skus?") ? json({ skus: [base, { ...base, skuId: "UNKNOWN", geoTaxonomy: undefined }] }) : json({ services: [{ serviceId: "S" }] });
    await publishTariffs(db, "gcp", "S", collectTariffs({ provider: "gcp", service: "S", gcpProject: "p", gcpToken: "t" }, fetcher, now));
    expect(queryTariffs(db, { region: "global" }).rows.map(row => row.native.skuId)).toEqual(["GLOBAL"]);
    const b = { db, provider: "gcp", region: "us-central1", service: "S", sku: "GLOBAL", key: "storage", unit: "GiBy" };
    expect(() => bindCharges([b])).toThrow(/No matching/);
    expect(() => bindCharges([{ ...b, sourceScope: "global", unit: "GBy" }])).toThrow(/incompatible unit/);
    expect(bindCharges([{ ...b, sourceScope: "global" }])[0]).toMatchObject({ region: "us-central1", effectiveAt: "2026-11-01T00:00:00.000Z" });
  });

  it("refuses to revive obsolete Azure units when a current meter changes", async () => {
    const fetcher = async () => json({ Items: [azureMeter, { ...azureMeter, unitOfMeasure: "GB", effectiveStartDate: "2026-12-01T00:00:00Z" }] });
    await publishTariffs(db, "azure", "svc", collectTariffs({ provider: "azure", service: "svc" }, fetcher, now));
    const b = { db, provider: "azure", region: "eastus", service: "svc", sku: "sku", meterId: "m", key: "storage", unit: "10 GB" };
    expect(() => bindCharges([b])).toThrow(/Current Azure tariff/);
  });

});
