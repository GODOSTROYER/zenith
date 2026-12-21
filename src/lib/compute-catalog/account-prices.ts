import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { z } from "zod";
import { canonicalComputeAccount, type AccountTargets } from "./account-identity";
import { addDecimal, compareUsd, computePeriodUsd, multiplyDecimal, subtractDecimal } from "./money";
import { PlatformSchema, type VmPlatform } from "./platform";
import type { PriceBook } from "./price-book";
import { readBoundedJson } from "./store";
import type { ComputeOffer, ComputeProvider } from "./types";

const text = z.string().trim().min(1).max(256).regex(/^[^\u0000-\u001f\u007f]+$/);
const decimal = z.string().regex(/^(?:0|[1-9]\d{0,14})(?:\.\d{1,15})?$/);
const time = z.string().datetime({ offset: true });
export const AccountProvider = z.enum(["aws", "gcp", "azure"]);
const rate = z.object({
  region: text, instanceType: text, zone: text.optional(), platform: PlatformSchema,
  currency: z.literal("USD"), documentId: text, rowId: text, sha256: z.string().regex(/^[0-9a-f]{64}$/),
  retrievedAt: time, effectiveAt: time, expiresAt: time, contractEndAt: z.union([time, z.literal("open_ended")]).optional(),
});
export const AccountRateSchema = z.discriminatedUnion("kind", [
  rate.extend({ kind: z.literal("negotiated_rate"), unit: z.literal("instance_hour"), hourlyUsd: decimal }).strict(),
  rate.extend({ kind: z.literal("discount"), unit: z.literal("percent_off_list"), percentOff: decimal.refine(v => compareUsd(v, "100") <= 0) }).strict(),
  rate.extend({ kind: z.enum(["committed_use", "reservation"]), unit: z.literal("allocated_instance"),
    availableUnits: z.number().int().positive().max(1_000_000), monthlyUsdPerUnit: decimal, incrementalHourlyUsd: decimal }).strict(),
]).refine(v => Date.parse(v.expiresAt) > Date.parse(v.effectiveAt), "Account rate validity is empty.");
const sourceRow = rate.omit({instanceType:true, zone:true, platform:true});
export const SupplementalRateSchema = z.discriminatedUnion("kind", [
  rate.extend({kind: z.literal("spot"), unit: z.literal("instance_hour"), hourlyUsd: decimal}).strict(),
  rate.extend({kind: z.literal("reservation_offer"), unit: z.literal("reservation_term"), months: z.number().int().positive().max(120),
    upfrontUsd: decimal, recurringMonthlyUsd: decimal}).strict(),
  sourceRow.extend({kind: z.literal("flat_usage"), unit: text, key: text, sku: text, unitUsd: decimal,
    tierFrom: decimal.refine(v => compareUsd(v, "0") === 0), tierEnd: z.literal("unbounded")}).strict(),
]).refine(v => Date.parse(v.expiresAt) > Date.parse(v.effectiveAt), "Account rate validity is empty.");
export const AccountBookSchema = z.object({
  version: z.literal(1), workspaceId: text, environmentId: text, provider: AccountProvider, accountId: text,
  bindingSha256: z.string().regex(/^[a-f0-9]{64}$/),
  rates: z.array(AccountRateSchema).max(100_000), supplemental: z.array(SupplementalRateSchema).max(100_000),
}).strict().superRefine((v, ctx) => {
  if (canonicalComputeAccount(v.provider, v.accountId) !== v.accountId) ctx.addIssue({ code: "custom", message: "Invalid canonical account." });
  const seen = new Set<string>();
  for (const r of [...v.rates, ...v.supplemental]) {
    if (r.contractEndAt && r.contractEndAt !== "open_ended" && Date.parse(r.contractEndAt) <= Date.parse(r.effectiveAt)) {
      ctx.addIssue({ code: "custom", message: "Contract ends before its rate becomes effective." });
    }
    if (r.kind === "spot" && v.provider === "aws" && !r.zone) ctx.addIssue({ code: "custom", message: "AWS Spot requires native zonal evidence." });
    const key = JSON.stringify([r.sha256, r.rowId]);
    if (seen.has(key)) ctx.addIssue({ code: "custom", message: "A source row was bound more than once." });
    seen.add(key);
  }
});

export type AccountBook = z.infer<typeof AccountBookSchema>;
type Rate = AccountBook["rates"][number];
export type PublicReason = "no_verified_target_account" | "account_terms_unpublished" | "account_terms_invalid" | "no_matching_account_term" |
  "account_term_expires_during_usage" | "account_term_stale" | "account_term_not_effective" | "account_term_expired" | "account_term_observed_in_future" | "account_terms_overlap";
export type AccountPriceBasis =
  | { basis: "public_fallback"; reason: PublicReason }
  | { basis: "verified_purchase_option"; kind: "spot" | "reservation_offer"; accountId: string; bindingSha256: string; documentId: string; rowId: string; sha256: string;
      retrievedAt: string; effectiveAt: string; expiresAt: string }
  | { basis: "account_terms"; kind: Rate["kind"]; accountId: string; bindingSha256: string; documentId: string; rowId: string; sha256: string;
      retrievedAt: string; effectiveAt: string; expiresAt: string; contractEndAt: string; projectionEndsAt: string; coveredUnits: number; publicUnits: number; monthlyFixedUsd: string };
type AccountState = { accountId: string; bindingSha256: string; rates: Map<string, Rate[]>; supplemental: AccountBook["supplemental"] } | { reason: PublicReason };
export type AccountPricingContext = Record<ComputeProvider, AccountState>;

export function accountBookPath(root: string, workspaceId: string, environmentId: string, provider: ComputeProvider, accountId: string) {
  return resolve(root, "accounts", createHash("sha256").update(JSON.stringify([workspaceId, environmentId, provider, accountId])).digest("hex") + ".json");
}

function termKey(region: string, type: string, zone: string | undefined, platform: VmPlatform) {
  return JSON.stringify([region, type, zone ?? null, platform.operatingSystem, platform.tenancy]);
}
export function indexAccountBook(book: AccountBook): AccountState {
  const rates = new Map<string, Rate[]>();
  for (const row of book.rates) {
    const key = termKey(row.region, row.instanceType, row.zone, row.platform);
    const group = rates.get(key);
    if (group) group.push(row); else rates.set(key, [row]);
  }
  return { accountId: book.accountId, bindingSha256: book.bindingSha256, rates, supplemental: book.supplemental };
}

export async function readProductionAccountPricing(workspaceId: string, environmentId: string, targets: AccountTargets, root = process.env.ZENITH_COMPUTE_PRICE_BOOK_DIR): Promise<AccountPricingContext> {
  async function read(provider: ComputeProvider): Promise<AccountState> {
    const account = canonicalComputeAccount(provider, targets[provider]);
    if (!account) return { reason: "no_verified_target_account" };
    if (!root) return { reason: "account_terms_unpublished" };
    try {
      const input = await readBoundedJson(accountBookPath(root, workspaceId, environmentId, provider, account), 64 * 1024 * 1024);
      const book = AccountBookSchema.parse(input);
      if (book.workspaceId !== workspaceId || book.environmentId !== environmentId || book.provider !== provider || book.accountId !== account) return { reason: "account_terms_invalid" };
      return indexAccountBook(book);
    } catch (err) { return { reason: (err as NodeJS.ErrnoException).code === "ENOENT" ? "account_terms_unpublished" : "account_terms_invalid" }; }
  }
  const [aws, gcp, azure] = await Promise.all([read("aws"), read("gcp"), read("azure")]);
  // Snapshot-only providers have no account-term pipeline: always public list rates.
  const none = { reason: "no_verified_target_account" } as const;
  return { aws, gcp, azure, digitalocean: none, hetzner: none, fly: none };
}

interface ComparedAccountRate {
  basis: AccountPriceBasis;
  monthlyUsd?: string;
  hourlyUsd?: string | null;
}

/** A quantity of monthly hours supplies no execution schedule. Reserve one UTC
 * calendar month, clamping end-of-month dates, or longer for a larger hour count. */
export function accountProjectionEnd(now: number, hours: number): number {
  const start = new Date(now);
  const lastNextMonth = new Date(now);
  lastNextMonth.setUTCMonth(start.getUTCMonth() + 2, 0);
  const end = new Date(now);
  end.setUTCMonth(start.getUTCMonth() + 1, Math.min(start.getUTCDate(), lastNextMonth.getUTCDate()));
  return Math.max(end.getTime(), now + hours * 3_600_000);
}

export function coversAccountProjection(row: { contractEndAt?: string; expiresAt: string }, horizon: number): boolean {
  return row.contractEndAt === "open_ended" || Date.parse(row.contractEndAt ?? row.expiresAt) >= horizon;
}

export function compareAccountRate(state: AccountState, offer: ComputeOffer, platform: VmPlatform, publicHourly: string | undefined,
  regionalPrice: boolean, now: number, maxAgeMs: number, hours: number, count: number, horizon: number): ComparedAccountRate {
  const fallback = (reason: PublicReason): ComparedAccountRate => ({ basis: { basis: "public_fallback", reason } });
  if ("reason" in state) return fallback(state.reason);
  const lookup = (zone?: string) => state.rates.get(termKey(offer.region, offer.instanceType, zone, platform)) ?? [];
  // A conflicting active zonal and regional binding is ambiguous unless the
  // source explicitly allocates one rate to the requested scope.
  const rows = [...(offer.zone ? lookup(offer.zone) : []), ...(regionalPrice ? lookup() : [])];
  if (!rows.length) return fallback("no_matching_account_term");
  const current = rows.filter(r => Date.parse(r.effectiveAt) <= now && now < Date.parse(r.expiresAt) && (r.contractEndAt === undefined || r.contractEndAt === "open_ended" || Date.parse(r.contractEndAt) > now) &&
    Date.parse(r.retrievedAt) <= now && now - Date.parse(r.retrievedAt) <= maxAgeMs);
  if (current.length > 1) return fallback("account_terms_overlap");
  if (!current.length) {
    if (rows.every(r => Date.parse(r.expiresAt) <= now || (r.contractEndAt && r.contractEndAt !== "open_ended" && Date.parse(r.contractEndAt) <= now))) return fallback("account_term_expired");
    if (rows.every(r => Date.parse(r.effectiveAt) > now)) return fallback("account_term_not_effective");
    if (rows.every(r => Date.parse(r.retrievedAt) > now)) return fallback("account_term_observed_in_future");
    return fallback("account_term_stale");
  }
  const r = current[0]!;
  if (!coversAccountProjection(r, horizon)) return fallback("account_term_expires_during_usage");
  let hourly: string;
  let fixed = "0", covered = count;
  if (r.kind === "negotiated_rate") hourly = multiplyDecimal(r.hourlyUsd, String(count));
  else if (r.kind === "discount") {
    if (publicHourly === undefined) return fallback("no_matching_account_term");
    hourly = multiplyDecimal(multiplyDecimal(publicHourly, subtractDecimal("1", multiplyDecimal(r.percentOff, "0.01"))), String(count));
  } else {
    covered = Math.min(count, r.availableUnits);
    if (covered < count && publicHourly === undefined) return fallback("no_matching_account_term");
    fixed = multiplyDecimal(r.monthlyUsdPerUnit, String(covered));
    hourly = multiplyDecimal(r.incrementalHourlyUsd, String(covered));
    if (covered < count) hourly = addDecimal(hourly, multiplyDecimal(publicHourly!, String(count - covered)));
  }
  const basis: AccountPriceBasis = { basis: "account_terms", kind: r.kind, accountId: state.accountId, bindingSha256: state.bindingSha256, documentId: r.documentId,
    rowId: r.rowId, sha256: r.sha256, retrievedAt: r.retrievedAt, effectiveAt: r.effectiveAt, expiresAt: r.expiresAt,
    contractEndAt: r.contractEndAt ?? r.expiresAt, projectionEndsAt: new Date(horizon).toISOString(), coveredUnits: covered, publicUnits: count - covered, monthlyFixedUsd: fixed };
  return { basis, hourlyUsd: compareUsd(fixed, "0") === 0 ? hourly : null, monthlyUsd: addDecimal(fixed, computePeriodUsd(hourly, hours, 1)) };
}


/** Supplemental purchase options use their own native terms. They never inherit a VM contract discount. */
export function accountSupplements(accounts: AccountPricingContext, now: number, maxAgeHours: number, horizon: number): PriceBook {
  const out: PriceBook = { version: 1, workspaceId: "", environmentId: "", options: [], charges: [] };
  for (const provider of AccountProvider.options) {
    const state = accounts[provider];
    if ("reason" in state) continue;
    for (const row of state.supplemental) {
      const age = now - Date.parse(row.retrievedAt);
      if (!(age >= 0 && age <= maxAgeHours * 3_600_000 && Date.parse(row.effectiveAt) <= now && now < Date.parse(row.expiresAt))) continue;
      if (row.contractEndAt && row.contractEndAt !== "open_ended" && Date.parse(row.contractEndAt) <= now) continue;
      if (row.kind === "flat_usage" && !coversAccountProjection(row, horizon)) continue;
      const accountEvidence = { accountId: state.accountId, bindingSha256: state.bindingSha256, documentId: row.documentId, rowId: row.rowId,
        sha256: row.sha256, retrievedAt: row.retrievedAt, effectiveAt: row.effectiveAt, expiresAt: row.expiresAt };
      const shared = { provider, region: row.region, source: row.documentId, retrievedAt: row.retrievedAt,
        effectiveAt: row.effectiveAt, expiresAt: row.expiresAt, accountEvidence };
      if (row.kind === "flat_usage") {
        out.charges.push({ ...shared, key: row.key, unit: row.unit, tiers: [{ from: "0", unitUsd: row.unitUsd }] });
      } else {
        const vm = { ...shared, instanceType: row.instanceType, zone: row.zone, id: JSON.stringify([row.sha256, row.rowId]), platform: row.platform };
        out.options.push(row.kind === "spot" ? { ...vm, model: "spot", hourlyUsd: row.hourlyUsd } :
          { ...vm, model: "commitment", months: row.months, upfrontUsd: row.upfrontUsd, recurringMonthlyUsd: row.recurringMonthlyUsd });
      }
    }
  }
  return out;
}
