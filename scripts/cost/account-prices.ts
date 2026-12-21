import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { parse as parseCsv } from "csv-parse/sync";
import { z } from "zod";
import { AccountBookSchema, AccountProvider, AccountRateSchema, SupplementalRateSchema, accountBookPath, type AccountBook } from "../../src/lib/compute-catalog/account-prices";
import { canonicalComputeAccount } from "../../src/lib/compute-catalog/account-identity";
import { canonicalPath } from "../../src/lib/compute-catalog/paths";
import { readBoundedBytes } from "../../src/lib/compute-catalog/store";

const size = 64 * 1024 ** 2;
const field = z.string().min(1).max(256).refine(v => !/[\x00-\x1f\x7f]/.test(v) && !Object.hasOwn(Object.prototype, v) && v !== "prototype");
const columns = z.object({
  rowId: field, accountId: field, region: field, instanceType: field.optional(), zone: field.optional(), operatingSystem: field.optional(), tenancy: field.optional(),
  unit: field, currency: field, effectiveAt: field, expiresAt: field, contractEndAt: field.optional(), hourlyUsd: field.optional(), percentOff: field.optional(),
  availableUnits: field.optional(), monthlyUsdPerUnit: field.optional(), incrementalHourlyUsd: field.optional(),
  months: field.optional(), upfrontUsd: field.optional(), recurringMonthlyUsd: field.optional(), sku: field.optional(),
  unitUsd: field.optional(), tierFrom: field.optional(), tierEnd: field.optional(),
}).strict();
const manifestSchema = z.object({
  version: z.literal(1), documents: z.array(z.object({ file: field, sha256: z.string().regex(/^[a-f0-9]{64}$/),
    documentId: field, kind: z.enum(["negotiated_rate", "discount", "committed_use", "reservation", "spot", "reservation_offer", "flat_usage"]),
    scope: z.enum(["regional", "zonal"]), usageKey: field.optional(), format: z.enum(["csv", "json"]), retrievedAt: z.string().datetime({ offset: true }), columns,
  }).strict()).min(1).max(64),
}).strict();

function nativeRows(content: Buffer, format: "csv" | "json"): unknown[] {
  if (format === "json") {
    const data: unknown = JSON.parse(content.toString("utf8"));
    if (!Array.isArray(data)) throw Error("Account JSON export must be an array of rate rows.");
    return data;
  }
  return parseCsv(content, { bom: true, skip_empty_lines: true, max_record_size: 1024 * 1024,
    columns(headers: string[]) {
      if (!headers.length || new Set(headers).size !== headers.length || headers.includes("__proto__")) throw Error("Invalid account CSV columns.");
      return headers;
    },
  });
}

function normalizedUnit(input: string) {
  if (["instance_hour", "Hrs", "hour", "hours", "1 Hour"].includes(input)) return "instance_hour";
  if (["percent_off_list", "% off list"].includes(input)) return "percent_off_list";
  return input;
}

/** Publish exact contract figures from operator-verified billing exports, never caller-supplied quote numbers. */
export async function publishAccountPrices(args: string[]) {
  const { values: v } = parseArgs({ args, options: {
    workspace: { type: "string" }, environment: { type: "string" }, provider: { type: "string" },
    account: { type: "string" }, dir: { type: "string" }, bindings: { type: "string" },
  } });
  const provider = AccountProvider.parse(v.provider);
  const account = canonicalComputeAccount(provider, v.account);
  if (!account || !v.workspace || !v.environment || !v.dir || !v.bindings) throw Error("Provide --workspace --environment --provider --account --dir and --bindings.");
  const bindings = await readBoundedBytes(v.bindings, 256 * 1024);
  const bindingSha256 = createHash("sha256").update(bindings).digest("hex");
  const empty = AccountBookSchema.parse({ version: 1, workspaceId: v.workspace, environmentId: v.environment, provider, accountId: account, bindingSha256, rates: [], supplemental: [] });
  const output = accountBookPath(v.dir, empty.workspaceId, empty.environmentId, provider, account);
  const canonicalOutput = await canonicalPath(output);
  const lockPath = await canonicalPath(output + ".lock.sqlite");
  const inputPath = async (p: string) => {
    const path = await canonicalPath(p);
    if (path === canonicalOutput || path === lockPath) throw Error("Account book output must be separate from billing inputs.");
    return path;
  };
  await inputPath(v.bindings);
  const manifest = manifestSchema.parse(JSON.parse(bindings.toString("utf8")));
  await mkdir(dirname(output), { recursive: true, mode: 0o700 });
  const lock = new DatabaseSync(lockPath);
  const tmp = output + "." + randomUUID() + ".tmp";
  try {
    lock.exec("BEGIN IMMEDIATE");
    const rates: AccountBook["rates"] = [];
    const supplemental: AccountBook["supplemental"] = [];
    let inputBytes = 0;
    for (const document of manifest.documents) {
      if ((document.scope === "zonal") !== !!document.columns.zone || document.kind === "flat_usage" && (document.scope !== "regional" || !document.usageKey)) {
        throw Error("Billing bindings must explicitly match regional or zonal scope and identify workload usage keys.");
      }
      const content = await readBoundedBytes(await inputPath(resolve(dirname(v.bindings), document.file)), size - inputBytes);
      inputBytes += content.length;
      if (createHash("sha256").update(content).digest("hex") !== document.sha256) throw Error("Account billing export checksum does not match its approved binding.");
      for (const obj of nativeRows(content, document.format)) {
        if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw Error("Invalid account billing row.");
        const row = obj as Record<string, unknown>;
        const get = (key: keyof typeof document.columns): string | undefined => {
          const name = document.columns[key];
          if (!name || !Object.hasOwn(row, name)) return undefined;
          const val = row[name];
          if (typeof val === "string") return val.trim();
          // Fractional monetary JSON numbers lose decimal precision during parsing.
          if (typeof val === "number" && Number.isSafeInteger(val)) return String(val);
          return undefined;
        };
        const rowAccount = canonicalComputeAccount(provider, get("accountId"));
        if (!rowAccount) throw Error("An account billing row is missing a valid account identifier.");
        if (rowAccount !== account) continue;
        const kind = document.kind;
        const identity = { documentId: document.documentId, rowId: get("rowId"), sha256: document.sha256, region: get("region"),
          retrievedAt: document.retrievedAt, effectiveAt: get("effectiveAt"), expiresAt: get("expiresAt"), currency: get("currency") };
        if (document.columns.contractEndAt && !get("contractEndAt")) throw Error("A billing row is missing its declared contract end.");
        const contractEnd = get("contractEndAt") ? { contractEndAt: get("contractEndAt") } : {};
        const zone = get("zone");
        if (document.scope === "zonal" && !zone) throw Error("A zonal billing row has no zone.");
        const hardware = { instanceType: get("instanceType"), ...(zone ? { zone } : {}),
          platform: { operatingSystem: get("operatingSystem")?.toLowerCase(), tenancy: get("tenancy")?.toLowerCase() } };
        const unit = normalizedUnit(get("unit") ?? "");
        const integer = (key: keyof typeof document.columns) => {
          const value = get(key);
          return value && /^[1-9]\d*$/.test(value) ? Number(value) : undefined;
        };
        if (kind === "flat_usage" || kind === "spot" || kind === "reservation_offer") {
          const fields = kind === "flat_usage" ? { unit: get("unit"), sku: get("sku"), key: document.usageKey,
            unitUsd: get("unitUsd"), tierFrom: get("tierFrom"), tierEnd: get("tierEnd") === "Inf" ? "unbounded" : get("tierEnd") } :
            kind === "spot" ? { ...hardware, unit, hourlyUsd: get("hourlyUsd") } :
            { ...hardware, unit, months: integer("months"), upfrontUsd: get("upfrontUsd"), recurringMonthlyUsd: get("recurringMonthlyUsd") };
          const parsed = SupplementalRateSchema.safeParse({ ...identity, ...contractEnd, kind, ...fields });
          if (!parsed.success) throw Error("A billing row is missing valid Spot, reservation or flat workload charge evidence.");
          supplemental.push(parsed.data);
        } else {
          const fields = kind === "discount" ? { percentOff: get("percentOff") } : kind === "negotiated_rate" ? { hourlyUsd: get("hourlyUsd") } :
            { availableUnits: integer("availableUnits"), monthlyUsdPerUnit: get("monthlyUsdPerUnit"), incrementalHourlyUsd: get("incrementalHourlyUsd") };
          const parsed = AccountRateSchema.safeParse({ ...identity, ...contractEnd, kind, ...hardware, unit, ...fields });
          if (!parsed.success) throw Error("An account billing row is missing valid hardware, platform, rate, unit, validity, or allocation evidence.");
          rates.push(parsed.data);
        }
        if (rates.length + supplemental.length > 100_000) throw Error("Account book exceeds its row limit.");
      }
    }
    if (!rates.length && !supplemental.length) throw Error("No billing export rows match the target account.");
    const book = AccountBookSchema.parse({ ...empty, rates, supplemental });
    const body = JSON.stringify(book);
    if (Buffer.byteLength(body) > size) throw Error("Account book exceeds its size limit.");
    await writeFile(tmp, body, { mode: 0o600, flag: "wx" });
    await rename(tmp, output);
    return { file: output, provider, accountId: account, rates: rates.length, supplemental: supplemental.length };
  } finally { lock.close(); await rm(tmp, { force: true }); }
}
