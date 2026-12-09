import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { z } from "zod";
import { accountProjectionEnd, compareAccountRate, type AccountPricingContext, type AccountPriceBasis } from "./account-prices";
import { BASE_PLATFORM, PlatformSchema, samePlatform, type VmPlatform } from "./platform";
import { usesRegionalPrice } from "./normalize-aws";
import { addDecimal, compareUsd, computePeriodUsd, divideTermUsd, multiplyDecimal, subtractDecimal } from "./money";
import { readBoundedJson } from "./store";
import type { ComputeOffer } from "./types";

const Label = z.string().trim().min(1).max(256).regex(/^[^\u0000-\u001f\u007f]+$/);
const Decimal = z.string().regex(/^(?:0|[1-9]\d{0,14})(?:\.\d{1,15})?$/);
const Time = z.string().datetime({ offset: true });
const Scope = z.object({ provider: z.enum(["aws", "gcp", "azure"]), region: Label });
const AccountEvidence = z.object({ accountId: Label, bindingSha256: z.string().regex(/^[0-9a-f]{64}$/), documentId: Label, rowId: Label,
  sha256: z.string().regex(/^[0-9a-f]{64}$/), retrievedAt: Time, effectiveAt: Time, expiresAt: Time }).strict();
const Evidence = Scope.extend({ accountEvidence: AccountEvidence.optional(), source: Label, retrievedAt: Time, effectiveAt: Time, expiresAt: Time });
export const PurchaseModel = z.enum(["on_demand", "spot", "commitment", "private"]);
const ProviderModels = z.array(PurchaseModel).max(4);
export const ScenarioSchema = z.object({
  platforms: z.array(PlatformSchema).min(1).max(10).optional(),
  providerModels: z.object({ aws: ProviderModels.optional(), gcp: ProviderModels.optional(), azure: ProviderModels.optional() }).strict().optional(),
  models: z.array(PurchaseModel).min(1).max(4).default(["on_demand"]),
  allowInterruptions: z.boolean().default(false),
  maxCommitmentMonths: z.number().int().min(0).max(120).default(0),
  monthlyUsage: z.array(z.object({ key: Label, unit: Label, quantity: Decimal }).strict()).max(32).default([]),
}).strict().superRefine((s, c) => {
  for (const models of Object.values(s.providerModels ?? {})) {
    if (models?.some(model => !s.models.includes(model))) c.addIssue({ code: "custom", message: "Provider purchase models must be included in the permitted purchase models." });
  }
  if (new Set(s.monthlyUsage.map(x => x.key)).size !== s.monthlyUsage.length) c.addIssue({ code: "custom", message: "Usage keys must be unique." });
  if (s.models.includes("spot") && !s.allowInterruptions) c.addIssue({ code: "custom", message: "Spot requires explicit interruption tolerance." });
  if (s.models.includes("commitment") && !s.maxCommitmentMonths) c.addIssue({ code: "custom", message: "Commitments require a positive maximum term." });
});
const Hardware = Evidence.extend({ platform: PlatformSchema.optional(), id: Label, instanceType: Label, zone: Label.optional() });
const ComponentSchema = z.object({
  key: Label, sku: Label, unit: Label, quantity: Decimal, unitUsd: Decimal, hourlyUsd: Decimal,
  source: Label, retrievedAt: Time, effectiveAt: Time, expiresAt: Time,
}).strict();
export const OptionSchema = z.discriminatedUnion("model", [
  Hardware.extend({ model: z.literal("on_demand"), hourlyUsd: Decimal, components: z.array(ComponentSchema).min(1).max(64) }).strict(),
  Hardware.extend({ model: z.enum(["spot", "private"]), hourlyUsd: Decimal }).strict(),
  Hardware.extend({ model: z.literal("commitment"), months: z.number().int().min(1).max(120), upfrontUsd: Decimal, recurringMonthlyUsd: Decimal }).strict(),
]);
export const ChargeSchema = Evidence.extend({
  key: Label, unit: Label,
  billing: z.object({ unit: Label, unitsPerInputUnit: Decimal.refine(v => compareUsd(v, "0") > 0) }).strict().optional(),
  tiers: z.array(z.object({ from: Decimal, unitUsd: Decimal }).strict()).min(1).max(128),
}).strict().superRefine((c, ctx) => {
  if (compareUsd(c.tiers[0]!.from, "0") !== 0 || c.tiers.some((v, i) => i && compareUsd(v.from, c.tiers[i - 1]!.from) <= 0)) ctx.addIssue({ code: "custom", message: "Marginal tiers must start at zero and increase strictly." });
});
export const PriceBookSchema = z.object({
  version: z.literal(1), workspaceId: Label, environmentId: Label,
  options: z.array(OptionSchema).max(500_000), charges: z.array(ChargeSchema).max(100_000),
}).strict().superRefine((book, ctx) => {
  const seen = new Set<string>();
  for (const row of [...book.options, ...book.charges]) {
    const key = JSON.stringify("model" in row ? [row.provider, row.region, row.zone ?? null, row.instanceType, row.model, row.id, row.platform?.operatingSystem ?? "linux", row.platform?.tenancy ?? "shared"] : [row.provider, row.region, row.key, row.unit]);
    if ("model" in row && row.model === "on_demand") {
      let total = "0";
      const ids = new Set<string>();
      for (const part of row.components) {
        if (Date.parse(part.expiresAt) <= Math.max(Date.parse(part.retrievedAt), Date.parse(part.effectiveAt)) || ids.has(part.key) || compareUsd(multiplyDecimal(part.quantity, part.unitUsd), part.hourlyUsd) !== 0 ||
          Date.parse(row.retrievedAt) > Date.parse(part.retrievedAt) || Date.parse(row.effectiveAt) < Date.parse(part.effectiveAt) || Date.parse(row.expiresAt) > Date.parse(part.expiresAt)) {
          ctx.addIssue({ code: "custom", message: "Native VM components must have unique keys, exact extended prices and matching effective periods." });
        }
        ids.add(part.key); total = addDecimal(total, part.hourlyUsd);
      }
      if (compareUsd(total, row.hourlyUsd) !== 0) ctx.addIssue({ code: "custom", message: "VM bundle must account for the full component total." });
    }
    if (seen.has(key)) ctx.addIssue({ code: "custom", message: "Duplicate price evidence for one option or usage dimension." });
    seen.add(key);
    if (Date.parse(row.expiresAt) <= Math.max(Date.parse(row.retrievedAt), Date.parse(row.effectiveAt))) ctx.addIssue({ code: "custom", message: "Rate expiry must follow retrieval and effective time." });
  }
});
export type PriceBook = z.infer<typeof PriceBookSchema>;
type Option = z.infer<typeof OptionSchema>;
type Charge = z.infer<typeof ChargeSchema>;
type Scenario = z.infer<typeof ScenarioSchema>;
export interface ScenarioQuote {
  accountPricing?: AccountPriceBasis;
  platform: VmPlatform;
  model: z.infer<typeof PurchaseModel>;
  id: string;
  source: string;
  retrievedAt: string;
  hourlyComputeUsd: string | null;
  monthlyComputeUsd: string;
  term?: { months: number; upfrontUsd: string; recurringMonthlyUsd: string; totalObligationUsd: string };
  components?: z.infer<typeof ComponentSchema>[];
  monthlyTotalUsd: string;
  charges: { accountEvidence?: z.infer<typeof AccountEvidence>; key: string; unit: string; quantity: string; monthlyUsd: string; source: string; retrievedAt: string; billedQuantity: string; billingUnit: string }[];
}
export function priceBookPath(root: string, workspaceId: string, environmentId: string) {
  return resolve(root, createHash("sha256").update(JSON.stringify([workspaceId, environmentId])).digest("hex") + ".json");
}
export async function readPriceBook(workspaceId: string, environmentId: string, root = process.env.ZENITH_COMPUTE_PRICE_BOOK_DIR): Promise<PriceBook | undefined> {
  if (!root) return undefined;
  try {
    const b = PriceBookSchema.parse(await readBoundedJson(priceBookPath(root, workspaceId, environmentId), 128 * 1024 * 1024));
    if (b.workspaceId !== workspaceId || b.environmentId !== environmentId) throw Error("Price book belongs to another environment.");
    return b;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
}
function append<T>(index: Map<string, T[]>, key: unknown[], value: T) {
  const k = JSON.stringify(key);
  const list = index.get(k);
  if (list) list.push(value); else index.set(k, [value]);
}
type RateTimes = Pick<z.infer<typeof Evidence>, "retrievedAt" | "effectiveAt" | "expiresAt">;
export function isCurrentRate(rate: RateTimes, now: number, maxAgeHours: number): boolean {
  const age = now - Date.parse(rate.retrievedAt);
  return age >= 0 && age <= maxAgeHours * 3_600_000 && Date.parse(rate.effectiveAt) <= now && now < Date.parse(rate.expiresAt);
}
export function indexBook(book: PriceBook | undefined, now: number, maxAgeHours: number) {
  const options = new Map<string, Option[]>(), charges = new Map<string, Charge[]>();
  const current = (r: RateTimes) => isCurrentRate(r, now, maxAgeHours);
  for (const r of book?.options ?? []) if (current(r) && (r.model !== "on_demand" || r.components.every(current))) append(options, [r.provider, r.region, r.instanceType, r.zone ?? null], r);
  for (const r of book?.charges ?? []) if (current(r)) append(charges, [r.provider, r.region, r.key, r.unit], r);
  return { options, charges, now, maxAgeMs: maxAgeHours * 3_600_000 };
}
function tierTotal(quantity: string, tariff: Charge): string {
  let total = "0";
  for (const [i, tier] of tariff.tiers.entries()) {
    if (compareUsd(quantity, tier.from) <= 0) break;
    const next = tariff.tiers[i + 1]?.from;
    const end = next && compareUsd(next, quantity) < 0 ? next : quantity;
    total = addDecimal(total, multiplyDecimal(subtractDecimal(end, tier.from), tier.unitUsd));
  }
  return total;
}
export function scenarioQuote(offer: ComputeOffer, scenario: Scenario, index: ReturnType<typeof indexBook>, hours: number, count: number, currentBase: boolean, accounts?: AccountPricingContext, horizon?: number): ScenarioQuote | null {
  const regionalPrice = offer.provider !== "aws" || !offer.zone || usesRegionalPrice("availability-zone", offer.zone, offer.region) || usesRegionalPrice("availability-zone-id", offer.zone, offer.region);
  if (!regionalPrice && scenario.monthlyUsage.length) return null;
  const charges: ScenarioQuote["charges"] = [];
  let additions = "0";
  for (const usage of scenario.monthlyUsage) {
    const rows = index.charges.get(JSON.stringify([offer.provider, offer.region, usage.key, usage.unit]));
    if (rows?.length !== 1) return null;
    const tariff = rows[0]!;
    const billedQuantity = multiplyDecimal(usage.quantity, tariff.billing?.unitsPerInputUnit ?? "1");
    const total = tierTotal(billedQuantity, tariff);
    additions = addDecimal(additions, total);
    charges.push({ ...(accounts && tariff.accountEvidence ? { accountEvidence: tariff.accountEvidence } : {}), ...usage, billedQuantity, billingUnit: tariff.billing?.unit ?? usage.unit, monthlyUsd: total, source: tariff.source, retrievedAt: tariff.retrievedAt });
  }
  const platforms = scenario.platforms ?? [BASE_PLATFORM];
  const models = (offer.provider === "aws" || offer.provider === "gcp" || offer.provider === "azure" ? scenario.providerModels?.[offer.provider] : undefined) ?? scenario.models;
  const quotes: ScenarioQuote[] = [];
  const currentNative: VmPlatform[] = [];
  function record(platform: VmPlatform, model: ScenarioQuote["model"], id: string, source: string, retrievedAt: string, monthly: string, hourly: string | null, term?: ScenarioQuote["term"], components?: ScenarioQuote["components"], accountPricing?: AccountPriceBasis) {
    quotes.push({ ...(accountPricing ? { accountPricing } : {}), platform, model, id, source, retrievedAt, monthlyComputeUsd: monthly, hourlyComputeUsd: hourly, monthlyTotalUsd: addDecimal(monthly, additions), charges, ...(term ? { term } : {}), ...(components ? { components } : {}) });
  }
  if (accounts) {
    const projectionEnd = horizon ?? accountProjectionEnd(index.now, hours);
    // Production receives only independently admitted public catalog evidence and
    // verified account books. Already-held allocations create no new purchase term.
    for (const platform of platforms) {
      const alternate = offer.platformRates?.find(r => samePlatform(r.platform, platform))?.price;
      const age = alternate && index.now - Date.parse(alternate.source.retrievedAt);
      const native = samePlatform(platform, BASE_PLATFORM) ? (currentBase ? offer.price : null) :
        regionalPrice && alternate && age !== undefined && age >= 0 && age <= index.maxAgeMs &&
        (!alternate.effectiveAt || Date.parse(alternate.effectiveAt) <= index.now) ? alternate : undefined;
      const compared = compareAccountRate(accounts[offer.provider], offer, platform, native?.hourlyUsd, regionalPrice, index.now, index.maxAgeMs, hours, count, projectionEnd);
      const basis = compared.basis;
      if (basis.basis === "account_terms" && compared.monthlyUsd !== undefined) {
        const model = basis.kind === "reservation" || basis.kind === "committed_use" ? "commitment" : "private";
        if (models.includes("on_demand") || models.includes(model)) {
          record(platform, model, basis.rowId, basis.documentId, basis.retrievedAt, compared.monthlyUsd, compared.hourlyUsd ?? null, undefined, undefined, basis);
        }
      } else if (native && models.includes("on_demand")) {
        record(platform, "on_demand", native.nativeSku ?? offer.id, native.source.url, native.source.retrievedAt,
          computePeriodUsd(native.hourlyUsd, hours, count), computePeriodUsd(native.hourlyUsd, 1, count), undefined, undefined, basis);
      }
    }
  } else if (models.includes("on_demand")) {
    const addNative = (platform: VmPlatform, price: NonNullable<ComputeOffer["price"]>) => {
      if (!platforms.some(p => samePlatform(p, platform))) return;
      currentNative.push(platform);
      record(platform, "on_demand", price.nativeSku ?? offer.id, price.source.url, price.source.retrievedAt,
        computePeriodUsd(price.hourlyUsd, hours, count), computePeriodUsd(price.hourlyUsd, 1, count));
    };
    if (currentBase && offer.price) addNative(BASE_PLATFORM, offer.price);
    for (const { platform, price } of offer.platformRates ?? []) {
      const age = index.now - Date.parse(price.source.retrievedAt);
      if (regionalPrice && age >= 0 && age <= index.maxAgeMs && (!price.effectiveAt || Date.parse(price.effectiveAt) <= index.now)) addNative(platform, price);
    }
  }
  const prefix = [offer.provider, offer.region, offer.instanceType];
  const zonal = offer.zone ? index.options.get(JSON.stringify([...prefix, offer.zone])) ?? [] : [];
  const optionKey = (row: Option) => JSON.stringify([row.model, row.id, row.platform?.operatingSystem ?? "linux", row.platform?.tenancy ?? "shared"]);
  const zonalIds = new Set(zonal.map(optionKey));
  const regional = regionalPrice ? index.options.get(JSON.stringify([...prefix, null])) ?? [] : [];
  const matching = regional.filter(row => !zonalIds.has(optionKey(row))).concat(zonal);
  const spotCounts = new Map<string, number>();
  if (accounts) for (const row of matching) {
    if (row.model !== "spot") continue;
    const platform = row.platform ?? BASE_PLATFORM;
    const key = platform.operatingSystem + "/" + platform.tenancy;
    spotCounts.set(key, (spotCounts.get(key) ?? 0) + 1);
  }
  for (const row of matching) {
    const platform = row.platform ?? BASE_PLATFORM;
    if (!platforms.some(p => samePlatform(p, platform))) continue;
    if (accounts && row.model === "spot" && spotCounts.get(platform.operatingSystem + "/" + platform.tenancy) !== 1) continue;
    if (!models.includes(row.model) || (row.provider === "aws" && row.model === "spot" && !row.zone)) continue;
    if (row.model === "on_demand" && (currentNative.some(p => samePlatform(p, platform)) || matching.filter(r => r.model === "on_demand" && samePlatform(r.platform ?? BASE_PLATFORM, platform)).length !== 1)) continue;
    const evidence = accounts && row.accountEvidence ? { ...row.accountEvidence, basis: "verified_purchase_option" as const,
      kind: row.model === "spot" ? "spot" as const : "reservation_offer" as const } : undefined;
    if (row.model === "commitment") {
      if (row.months > scenario.maxCommitmentMonths) continue;
      const upfrontUsd = multiplyDecimal(row.upfrontUsd, String(count));
      const recurringMonthlyUsd = multiplyDecimal(row.recurringMonthlyUsd, String(count));
      const totalObligationUsd = addDecimal(upfrontUsd, multiplyDecimal(recurringMonthlyUsd, String(row.months)));
      record(platform, row.model, row.id, row.source, row.retrievedAt, divideTermUsd(totalObligationUsd, row.months), null, { months: row.months, upfrontUsd, recurringMonthlyUsd, totalObligationUsd }, undefined, evidence);
    } else {
      record(platform, row.model, row.id, row.source, row.retrievedAt, computePeriodUsd(row.hourlyUsd, hours, count), computePeriodUsd(row.hourlyUsd, 1, count), undefined, row.model === "on_demand" ? row.components : undefined, evidence);
    }
  }
  const priority = ["on_demand", "private", "spot", "commitment"];
  quotes.sort((a, b) => compareUsd(a.monthlyTotalUsd, b.monthlyTotalUsd) || priority.indexOf(a.model) - priority.indexOf(b.model) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) || a.platform.operatingSystem.localeCompare(b.platform.operatingSystem) || a.platform.tenancy.localeCompare(b.platform.tenancy));
  return quotes[0] ?? null;
}
