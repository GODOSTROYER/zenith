/** Convert EC2 regional All Upfront terms into exact, zonally scoped commitment options. */
import { randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { compareUsd } from "../../src/lib/compute-catalog/money";
import { usesRegionalPrice } from "../../src/lib/compute-catalog/normalize-aws";
import { canonicalPath } from "../../src/lib/compute-catalog/paths";
import { OptionSchema } from "../../src/lib/compute-catalog/price-book";
import type { ComputeOffer } from "../../src/lib/compute-catalog/types";
import { matchesOfferingRegion } from "../../src/lib/compute-catalog/offering-evidence";
import { providerRegions } from "./service-prices/hardware";

const TTL = 24 * 3_600_000;
const SOURCE = /^https:\/\/pricing\.us-east-1\.amazonaws\.com\/offers\/v1\.0\/aws\/AmazonEC2\/(?:current|\d{8,20})\/index\.csv$/;
const DECIMAL = /^(?:0|[1-9]\d{0,14})(?:\.\d{1,15})?$/;
const ID = /^[A-Z0-9]{1,32}$/;
type Native = Record<string, unknown>;
type Term = {
  effective: number; observed: number; source: string; sku: string; code: string; length: number; offeringClass: string;
  upfront?: string; hourly?: string; invalid: boolean;
};
function time(input: unknown): number {
  if (typeof input !== "string") return NaN;
  if (/^\d{4}-\d\d-\d\d$/.test(input)) return Date.parse(input + "T00:00:00Z");
  return /^\d{4}-\d\d-\d\dT.+(?:Z|[+-]\d\d:\d\d)$/.test(input) ? Date.parse(input) : NaN;
}
const fresh = (t: number, now: number) => t <= now && now - t < TTL;
function zonalSku(offer: ComputeOffer, asOf: number): string | undefined {
  if (!offer.zone || !usesRegionalPrice("availability-zone-id", offer.zone, offer.region) &&
      !usesRegionalPrice("availability-zone", offer.zone, offer.region)) return;
  if (offer.offeringState !== "offered" || offer.operatingSystem !== "linux" || offer.tenancy !== "shared" ||
      !offer.offeringSource || !matchesOfferingRegion(offer.offeringSource, offer.region) || !fresh(time(offer.offeringSource.retrievedAt), asOf) ||
      offer.specSource.kind !== "aws_instance_types" || !fresh(time(offer.specSource.retrievedAt), asOf) ||
      offer.price?.source.kind !== "aws_ec2_prices" || !fresh(time(offer.price.source.retrievedAt), asOf)) return;
  return offer.price.nativeSku;
}
function ingest(terms: Map<string, Term>, n: Native, sku: string, want: Set<string>, region: string, source: string, retrieved: number, asOf: number) {
  if (n.SKU !== sku) throw Error("AWS tariff SKU disagrees with the indexed product.");
  if (n.TermType !== "Reserved" || typeof n.OfferTermCode !== "string" || !ID.test(n.OfferTermCode)) return;
  const effective = time(n.EffectiveDate);
  if (!Number.isFinite(effective)) throw Error("Invalid AWS Reserved term effective date.");
  if (effective > asOf) return;
  const code = n.OfferTermCode;
  const prior = terms.get(code);
  if (prior && prior.effective > effective) return;
  const length = n.LeaseContractLength === "1yr" ? 12 : n.LeaseContractLength === "3yr" ? 36 : 0;
  const offeringClass = String(n.OfferingClass);
  const term: Term = prior?.effective === effective ? prior : { effective, observed: retrieved, sku, source, code, length, offeringClass, invalid: false };
  terms.set(code, term);
  term.observed = Math.min(term.observed, retrieved);
  const productType = n["Instance Type"];
  const isHardware = typeof productType === "string" && want.has(productType) && n["Product Family"] === "Compute Instance" && n.serviceCode === "AmazonEC2" &&
    n["Region Code"] === region && n["Location Type"] === "AWS Region" && n.Tenancy === "Shared" && n["Operating System"] === "Linux" &&
    n["Pre Installed S/W"] === "NA" && n.CapacityStatus === "Used" && n.operation === "RunInstances" &&
    (!n.AvailabilityZone || n.AvailabilityZone === "NA") && n["License Model"] === "No License required";
  const nativeRate = typeof n.RateCode === "string" && n.RateCode.startsWith(sku + "." + code + ".") && ID.test(n.RateCode.slice(sku.length + code.length + 2));
  if (!isHardware || !nativeRate || source !== term.source || n.Currency !== "USD" || n.PurchaseOption !== "All Upfront" ||
      length !== term.length || !length || offeringClass !== term.offeringClass || !["standard", "convertible"].includes(offeringClass) ||
      [n.AppliesTo, n.RelatedTo].some(v => v && v !== "[]" && v !== "NA") || typeof n.PricePerUnit !== "string" || !DECIMAL.test(n.PricePerUnit)) {
    term.invalid = true;
    return;
  }
  const flat = n.StartingRange === "0" && n.EndingRange === "Inf";
  if (n.Unit === "Hrs" && flat && compareUsd(n.PricePerUnit, "0") === 0 && term.hourly === undefined) {
    term.hourly = "0";
  } else if (n.Unit === "Quantity" && n.PriceDescription === "Upfront Fee" && ((!n.StartingRange && !n.EndingRange) || flat) &&
      compareUsd(n.PricePerUnit, "0") > 0 && term.upfront === undefined) {
    term.upfront = n.PricePerUnit;
  } else {
    term.invalid = true;
  }
}

export async function exportAwsReservedOptions(database: string, hardware: string, output: string, now = new Date().toISOString()) {
  const asOf = time(now);
  if (!Number.isFinite(asOf)) throw Error("Invalid price comparison time.");
  const paths = await Promise.all([database, hardware, output].map(canonicalPath));
  if (new Set(paths).size !== paths.length) throw Error("Tariffs, hardware and output must use separate paths.");
  const db = new DatabaseSync(database, { readOnly: true });
  const stage = output + "." + randomUUID() + ".tmp";
  let count = 0, bytes = 0;
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
    const meta = db.prepare("SELECT provider, service_filter, rate_count, completed_at FROM snapshot").get();
    if (meta?.provider !== "aws" || !meta.completed_at || Number(meta.rate_count) <= 0 || (meta.service_filter !== null && meta.service_filter !== "AmazonEC2")) {
      throw Error("Expected a completed AWS tariff snapshot that includes AmazonEC2.");
    }
    const rates = db.prepare("SELECT r.source,r.sku,r.retrieved_at,r.native FROM locations l JOIN rates r ON r.id=l.rate WHERE l.region=? AND r.service='AmazonEC2'");
    await mkdir(dirname(output), { recursive: true, mode: 0o700 });
    const file = await open(stage, "wx", 0o600);
    try {
      await file.writeFile("[");
      for await (const { region, offers } of providerRegions(hardware, "aws")) {
        const shapes = new Map<string, Set<string>>();
        for (const offer of offers) {
          const sku = zonalSku(offer, asOf);
          if (!sku || !ID.test(sku)) continue;
          const machines = shapes.get(sku) ?? new Set<string>();
          machines.add(offer.instanceType);
          shapes.set(sku, machines);
        }
        if (!shapes.size) continue;
        const terms = new Map<string, Map<string, Term>>();
        for (const row of rates.iterate(region)) {
          const sku = String(row.sku);
          const machines = shapes.get(sku);
          if (!machines || machines.size !== 1) continue;
          if (typeof row.source !== "string" || !SOURCE.test(row.source) || typeof row.native !== "string") throw Error("Unexpected AWS EC2 tariff source.");
          const group = terms.get(sku) ?? new Map<string, Term>();
          ingest(group, JSON.parse(row.native) as Native, sku, machines, region, row.source, time(row.retrieved_at), asOf);
          terms.set(sku, group);
        }
        for (const offer of offers) {
          const sku = zonalSku(offer, asOf);
          if (!sku) continue;
          for (const term of terms.get(sku)?.values() ?? []) {
            if (term.invalid || term.upfront === undefined || term.hourly !== "0" || !fresh(term.observed, asOf)) continue;
            const option = OptionSchema.parse({
              id: [sku, term.code, term.offeringClass].join("."), provider: "aws", model: "commitment", region, zone: offer.zone,
              instanceType: offer.instanceType, months: term.length, upfrontUsd: term.upfront, recurringMonthlyUsd: "0",
              effectiveAt: new Date(term.effective).toISOString(), retrievedAt: new Date(term.observed).toISOString(),
              expiresAt: new Date(term.observed + TTL).toISOString(), source: term.source + "#" + sku + "." + term.code,
            });
            const line = (count ? ",\n" : "\n") + JSON.stringify(option);
            bytes += Buffer.byteLength(line);
            if (++count > 500_000 || bytes + 4 > 128 * 1024 * 1024) throw Error("Reserved options exceed the price-book size limit.");
            await file.writeFile(line);
          }
        }
      }
      await file.writeFile("\n]\n");
      await file.sync();
    } finally { await file.close(); }
    await rename(stage, output);
    return { options: count, output };
  } finally { db.close(); await rm(stage, { force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  (async () => {
    const { values } = parseArgs({ options: { db: { type: "string" }, catalog: { type: "string" }, out: { type: "string" }, help: { type: "boolean" } } });
    const usage = "compute:reserved --db aws-prices.sqlite --catalog hardware.sqlite --out aws-reserved-options.json";
    if (values.help) { console.log(usage); return; }
    if (!values.db || !values.catalog || !values.out) throw Error(usage);
    console.log(JSON.stringify(await exportAwsReservedOptions(values.db, values.catalog, values.out)));
  })().catch(e => { console.error(e instanceof Error ? e.message : "Reserved price conversion failed."); process.exitCode = 1; });
}
