/** Compose public VM purchase options from one completed tariff snapshot and native hardware evidence. */
import { randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { z } from "zod";
import { composeGcpPrice, gcpMeter, gcpPriceParts } from "../../src/lib/compute-catalog/gcp-meters";
import { providerRegions } from "./service-prices/hardware";
import { decimalUnits, googleMoney, object, rows, resolvePrice, type PriceCandidate } from "../../src/lib/compute-catalog/normalize-common";
import { canonicalPath } from "../../src/lib/compute-catalog/paths";
import { OptionSchema } from "../../src/lib/compute-catalog/price-book";
import type { ComputeOffer, SourceEvidence } from "../../src/lib/compute-catalog/types";

type Option = z.infer<typeof OptionSchema>;
type CandidateMap = Map<string, PriceCandidate[]>;
const services = { gcp: "6F81-5844-456A", azure: "DZH313Z7MMC8" };
const endpoints = { gcp: "https://cloudbilling.googleapis.com/v1/services/6F81-5844-456A/skus", azure: "https://prices.azure.com/api/retail/prices" };
const maxAge = 24 * 3_600_000;
const asTime = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d\d:\d\d)$/.test(v) ? Date.parse(v) : NaN;
const fresh = (v: string, now: number) => { const at = asTime(v); return at <= now && now - at < maxAge; };

function add(map: CandidateMap, key: string, candidate: PriceCandidate) {
  const group = map.get(key);
  if (group) group.push(candidate); else map.set(key, [candidate]);
}

function azureMeters(map: CandidateMap, item: Record<string, unknown>, region: string, source: SourceEvidence, asOf: number) {
  if (item.serviceName !== "Virtual Machines" || item.serviceId !== services.azure || item.armRegionName !== region || item.isPrimaryMeterRegion !== true) return;
  if (typeof item.productName !== "string" || !/^Virtual Machines .+ Series$/i.test(item.productName)) return;
  const labels = [item.productName, item.skuName, item.meterName].join(" ");
  if (/Windows|SQL|Red Hat|RHEL|SUSE|Ubuntu Pro|Low\s*Priority|Dedicated Host|Cloud Services|Promo/i.test(labels)) return;
  const spot = item.type === "Consumption" && /\bSpot$/i.test(String(item.skuName)) && /\bSpot$/i.test(String(item.meterName));
  const term = item.type === "Reservation" && !/\bSpot\b/i.test(labels)
    ? ({ "1 Year": 12, "3 Years": 36 } as Record<string, number>)[String(item.reservationTerm)] : undefined;
  if ((!spot && !term) || typeof item.armSkuName !== "string" || typeof item.meterId !== "string" || typeof item.skuId !== "string") return;
  const at = asTime(item.effectiveStartDate);
  if (!Number.isFinite(at) || at > asOf) return;
  const valid = fresh(source.retrievedAt, asOf) && item.currencyCode === "USD" && item.unitOfMeasure === "1 Hour" && item.tierMinimumUnits === 0;
  add(map, JSON.stringify([item.armSkuName, spot ? "spot" : term]), {
    source, nativeSku: item.skuId + ":" + item.meterId, effectiveAt: new Date(at).toISOString(),
    amount: valid ? decimalUnits(item.retailPrice) ?? null : null,
  });
}

function googleMeters(map: CandidateMap, item: Record<string, unknown>, region: string, source: SourceEvidence, asOf: number) {
  const category = object(item.category);
  if (category.serviceDisplayName !== "Compute Engine" || category.resourceFamily !== "Compute" || category.usageType !== "Preemptible") return;
  if (!Array.isArray(item.serviceRegions) || !item.serviceRegions.includes(region) || typeof item.skuId !== "string") return;
  if (typeof item.description !== "string" || !item.description.startsWith("Spot Preemptible ")) return;
  // Spot's custom extended-memory SKU includes "Instance" on families whose on-demand label omits it.
  const label = item.description.slice("Spot Preemptible ".length).replace(/^(Custom|N2 Custom|N2D AMD Custom) Extended Instance Ram /i, "$1 Extended Ram ");
  const meter = gcpMeter(label);
  if (!meter) return;
  for (const info of rows(item.pricingInfo)) {
    const at = asTime(info.effectiveTime);
    if (!Number.isFinite(at) || at > asOf) continue;
    const expr = object(info.pricingExpression), tiers = rows(expr.tieredRates);
    const valid = fresh(source.retrievedAt, asOf) && expr.usageUnit === meter.unit && tiers.length === 1 && (tiers[0]!.startUsageAmount ?? 0) === 0;
    add(map, region + ":" + meter.name, { source, nativeSku: item.skuId, effectiveAt: new Date(at).toISOString(),
      amount: valid ? googleMoney(tiers[0]!.unitPrice) ?? null : null });
  }
}

function eligibleShape(offer: ComputeOffer, asOf: number): boolean {
  if (offer.offeringState !== "offered" || !fresh(offer.specSource.retrievedAt, asOf)) return false;
  const source = new URL(offer.specSource.url);
  if (offer.provider === "azure") return offer.specSource.kind === "azure_resource_skus" && source.origin === "https://management.azure.com" && /\/providers\/Microsoft\.Compute\/skus$/i.test(source.pathname);
  // The hardware snapshot schema omits attached accelerators. A successful native on-demand composition
  // establishes that the shape's billable components were fully recognized before repricing them at Spot rates.
  return offer.provider === "gcp" && !!offer.price && offer.specSource.kind === "gcp_machine_types" && source.origin === "https://compute.googleapis.com" && /\/machineTypes(?:\/[^/]+)?$/.test(source.pathname);
}

function* quote(offer: ComputeOffer, meters: CandidateMap, asOf: number): Generator<Option> {
  if (!eligibleShape(offer, asOf)) return;
  const { provider, instanceType, region, zone } = offer;
  const models = provider === "gcp" ? ["spot"] as const : ["spot", 12, 36] as const;
  for (const model of models) {
    let price;
    if (provider === "gcp") {
      const parts = gcpPriceParts(instanceType, offer.vcpus, offer.memoryMiB, offer.cpuMode === "shared");
      price = parts && composeGcpPrice(region, parts, meters, []);
    } else {
      price = resolvePrice(meters.get(JSON.stringify([instanceType, model])) ?? []).price;
    }
    if (!price?.effectiveAt || !price.nativeSku) continue;
    const common = { provider, region, instanceType, ...(zone ? { zone } : {}), id: price.nativeSku, source: price.source.url,
      retrievedAt: price.source.retrievedAt, effectiveAt: price.effectiveAt, expiresAt: new Date(Date.parse(price.source.retrievedAt) + maxAge).toISOString() };
    yield OptionSchema.parse(model === "spot" ? { ...common, model, hourlyUsd: price.hourlyUsd }
      : { ...common, model: "commitment", months: model, upfrontUsd: price.hourlyUsd, recurringMonthlyUsd: "0" });
  }
}

export async function exportNativePriceOptions(database: string, catalog: string, output: string, now = new Date().toISOString()) {
  const asOf = asTime(now);
  if (!Number.isFinite(asOf)) throw Error("Invalid price evaluation time.");
  const canonical = await Promise.all([database, catalog, output].map(canonicalPath));
  if (new Set(canonical).size !== canonical.length) throw Error("Tariffs, hardware and option output must use separate paths.");
  const db = new DatabaseSync(database, { readOnly: true });
  const stage = output + "." + randomUUID() + ".tmp";
  let count = 0, bytes = 0;
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
    const meta = db.prepare("SELECT provider, service_filter, rate_count, completed_at FROM snapshot").get();
    if (!meta || (meta.provider !== "gcp" && meta.provider !== "azure") || !meta.completed_at || Number(meta.rate_count) <= 0) throw Error("Expected a completed GCP or Azure tariff snapshot.");
    const provider = meta.provider, service = services[provider];
    if (meta.service_filter !== null && meta.service_filter !== service) throw Error("Tariff snapshot does not include the provider's virtual machine service.");
    const rates = db.prepare("SELECT r.source,r.sku,r.retrieved_at,r.native FROM locations l JOIN rates r ON r.id=l.rate WHERE l.region=? AND r.service=?");
    await mkdir(dirname(output), { recursive: true });
    const file = await open(stage, "wx", 0o600);
    try {
      await file.writeFile("[\n");
      for await (const { region, offers } of providerRegions(catalog, provider)) {
        const meters: CandidateMap = new Map();
        for (const row of rates.iterate(region, service)) {
          if (row.source !== endpoints[provider] || typeof row.retrieved_at !== "string" || typeof row.native !== "string") throw Error("Unexpected native tariff evidence.");
          const item = object(JSON.parse(row.native));
          if (item.skuId !== row.sku) throw Error("Native tariff SKU does not match its indexed source.");
          const evidence: SourceEvidence = { kind: provider === "azure" ? "azure_retail_prices" : "gcp_skus", url: row.source, retrievedAt: row.retrieved_at };
          if (provider === "azure") azureMeters(meters, item, region, evidence, asOf); else googleMeters(meters, item, region, evidence, asOf);
        }
        for (const offer of offers) for (const option of quote(offer, meters, asOf)) {
          const line = (count ? ",\n" : "") + JSON.stringify(option);
          bytes += Buffer.byteLength(line);
          if (++count > 500_000 || bytes + 4 > 128 * 1024 * 1024) throw Error("Native price options exceed supported publication limits.");
          await file.writeFile(line);
        }
      }
      if (!count) throw Error("No current comparable native VM purchase options matched the hardware catalog.");
      await file.writeFile("\n]\n"); await file.sync();
    } finally { await file.close(); }
    await rename(stage, output);
    return { provider, options: count, output };
  } finally { db.close(); await rm(stage, { force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  (async () => {
    const { values } = parseArgs({ options: { db: { type: "string" }, catalog: { type: "string" }, out: { type: "string" } } });
    if (!values.db || !values.catalog || !values.out) throw Error("Usage: native-price-options --db PRICES.sqlite --catalog HARDWARE --out OPTIONS.json");
    console.log(JSON.stringify(await exportNativePriceOptions(resolve(values.db), resolve(values.catalog), resolve(values.out))));
  })().catch(e => { console.error(e instanceof Error ? e.message : "Native price export failed."); process.exitCode = 1; });
}
