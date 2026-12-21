import { z } from "zod";
import { ChargeSchema } from "../../../src/lib/compute-catalog/price-book";
import { addDecimal, compareUsd, decimalFromNumber } from "../../../src/lib/compute-catalog/money";
import { queryTariffs } from "./database";

const Binding = z.object({
  db: z.string().min(1), provider: z.enum(["aws", "azure", "gcp"]), region: z.string().min(1),
  service: z.string().min(1), sku: z.string().min(1), key: z.string().min(1), unit: z.string().min(1),
  sourceScope: z.enum(["regional", "global"]).default("regional"),
  destination: z.string().min(1).optional(),
  dedicatedMonthlyTierPool: z.boolean().default(false),
  usageUnit: z.string().min(1).optional(), nativeUnitsPerUsageUnit: z.string().min(1).optional(),
  meterId: z.string().min(1).optional(), offerTermCode: z.string().min(1).optional(),
  maxAgeHours: z.number().positive().max(720).default(24),
}).strict();
type Tier = { from: string; unitUsd: string };
type Native = Record<string, unknown>;
const record = (x: unknown): Native => {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw Error("Expected a native pricing object.");
  return x as Native;
};
function dec(value: unknown): string {
  const text = typeof value === "number" ? decimalFromNumber(value) : value;
  if (typeof text !== "string" || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) throw Error("Invalid native pricing quantity.");
  return text;
}
function time(value: unknown): number {
  const text = String(value);
  const t = Date.parse(/^\d{4}-\d\d-\d\d$/.test(text) ? text + "T00:00:00Z" : text);
  if (!Number.isFinite(t)) throw Error("Missing native tariff effective date.");
  return t;
}
type Config = z.infer<typeof Binding>;
type Version = { native: Native; effective: number; retrieved: number; source: string };
function parseSchedule(version: Version, b: Config): { tiers: Tier[]; end?: string } {
  const n = version.native;
  if (b.provider === "aws") {
    if (n.Unit !== b.unit || n.Currency !== "USD" || [n.AppliesTo, n.RelatedTo].some(v => v && v !== "[]" && v !== "NA")) {
      throw Error("Current AWS tariff has an incompatible unit, currency, or related-SKU price.");
    }
    return { tiers: [{ from: dec(n.StartingRange), unitUsd: dec(n.PricePerUnit) }], end: String(n.EndingRange) };
  }
  if (b.provider === "azure") {
    if (n.unitOfMeasure !== b.unit || n.currencyCode !== "USD" || n.isPrimaryMeterRegion === false) throw Error("Current Azure tariff has an incompatible unit, currency, or scope.");
    return { tiers: [{ from: dec(n.tierMinimumUnits), unitUsd: dec(n.retailPrice) }] };
  }
  const expression = record(n.pricingExpression);
  if (expression.usageUnit !== b.unit || !Array.isArray(expression.tieredRates) || !expression.tieredRates.length) throw Error("Current GCP tariff has an incompatible unit or missing tiers.");
  if (expression.tieredRates.length > 1) {
    const aggregation = record(n.aggregationInfo);
    if (!b.dedicatedMonthlyTierPool || aggregation.aggregationInterval !== "MONTHLY" || Number(aggregation.aggregationCount ?? 1) !== 1) throw Error("Tiered GCP usage requires a dedicated one-month aggregation pool.");
  }
  return { tiers: expression.tieredRates.map(record).map(t => {
    const price = record(t.unitPrice);
    if (price.currencyCode !== "USD") throw Error("Non-USD Google Cloud tier.");
    const nanos = Number(price.nanos ?? 0);
    if (!Number.isSafeInteger(nanos) || nanos < 0 || nanos >= 1e9) throw Error("Invalid native money nanos.");
    return { from: dec(t.startUsageAmount ?? 0), unitUsd: addDecimal(dec(price.units ?? "0"), "0." + String(nanos).padStart(9, "0")) };
  }) };
}

/** Bind only exact operator-selected product, billing unit, region and native meter. */
export function bindCharges(input: unknown, query: typeof queryTariffs = queryTariffs) {
  return z.array(Binding).min(1).max(5000).parse(input).map(b => {
    const lookupRegion = b.sourceScope === "global" ? "global" : b.region;
    const { rows, snapshot, nextAfterId } = query(b.db, { service: b.service, region: lookupRegion, sku: b.sku, limit: 500 });
    if (!snapshot || snapshot.provider !== b.provider || nextAfterId !== null) throw Error("Mismatched source or ambiguous price selection.");
    if (b.destination && b.provider !== "aws") throw Error("A destination selector is supported only for directional AWS prices.");
    const candidates: Version[] = [];
    for (const row of rows) {
      const n = record(row.native);
      const retrieved = time(row.retrieved_at), source = String(row.source);
      const add = (native: Native, at: unknown) => {
        const effective = time(at);
        if (effective <= retrieved) candidates.push({ native, effective, retrieved, source });
      };
      if (b.provider === "aws") {
        if (!b.offerTermCode || n.OfferTermCode !== b.offerTermCode || n.TermType !== "OnDemand") continue;
        const destination = n["To Region Code"] || n["To Location"] || undefined;
        if (destination !== b.destination) continue;
        add(n, n.EffectiveDate);
      } else if (b.provider === "azure") {
        if (b.meterId && n.meterId === b.meterId && n.type === "Consumption") add(n, n.effectiveStartDate);
      } else {
        if (!Array.isArray(n.pricingInfo) || !n.pricingInfo.length) throw Error("No price schedule on the selected native GCP SKU.");
        for (const p of n.pricingInfo.map(record)) add(p, p.effectiveTime);
      }
    }
    if (!candidates.length) throw Error("No matching current native tariff for " + b.key);
    // Select the current version before checking its units, tiers or currency. A stale
    // version must never be silently revived by a changed billing schema.
    const latest = Math.max(...candidates.map(c => c.effective));
    const selected = candidates.filter(c => c.effective === latest).map(c => ({ ...c, ...parseSchedule(c, b) }));
    selected.sort((a, c) => compareUsd(a.tiers[0]!.from, c.tiers[0]!.from));
    if (b.provider === "gcp" && selected.length !== 1) throw Error("Conflicting GCP rate schedules.");
    if (b.provider === "aws") {
      for (const [i, tier] of selected.entries()) {
        const next = selected[i + 1];
        if (next ? compareUsd(dec(tier.end), next.tiers[0]!.from) !== 0 : !/^(Inf|Infinity)$/i.test(tier.end ?? "")) throw Error("Incomplete AWS usage tiers.");
      }
    }
    const observed = Math.min(...selected.map(c => c.retrieved));
    return ChargeSchema.parse({ provider: b.provider, region: b.region, key: b.key, unit: b.usageUnit ?? b.unit,
      billing: { unit: b.unit, unitsPerInputUnit: b.nativeUnitsPerUsageUnit ?? "1" },
      source: selected[0]!.source + "#" + b.sku + (b.meterId ? "/" + b.meterId : ""), retrievedAt: new Date(observed).toISOString(),
      effectiveAt: new Date(latest).toISOString(), expiresAt: new Date(observed + b.maxAgeHours * 3_600_000).toISOString(),
      tiers: selected.flatMap(c => c.tiers),
    });
  });
}
