/** Price an explicitly mapped zonal GCP machine against verified native inventory and flat regional meters. */
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { z } from "zod";
import { addDecimal, compareUsd, multiplyDecimal } from "../../src/lib/compute-catalog/money";
import { gcpMachineRows } from "../../src/lib/compute-catalog/normalize-gcp";
import { object, positiveInteger, source } from "../../src/lib/compute-catalog/normalize-common";
import { OptionSchema } from "../../src/lib/compute-catalog/price-book";
import { parseRawComputeSnapshots, readBoundedJson } from "../../src/lib/compute-catalog/store";
import { bindCharges } from "./service-prices/bind";
import { queryTariffs } from "./service-prices/database";
import { providerRegions } from "./service-prices/hardware";

const label = z.string().min(1).max(256);
const positive = z.string().regex(/^(?:0|[1-9]\d{0,14})(?:\.\d{1,15})?$/).refine(n => compareUsd(n, "0") > 0);
const configSchema = z.object({
  provider: z.literal("gcp"), service: z.literal("6F81-5844-456A"), db: label, hardwareSnapshot: label,
  region: label, zone: label, instanceType: label,
  requiredComponents: z.array(label).min(2).max(32),
  components: z.array(z.object({
    key: label, sku: label, unit: label, quantity: positive, description: label, unitsPerPartitionHour: positive.optional(),
  }).strict()).min(2).max(32), maxAgeHours: z.number().positive().max(720).default(24),
}).strict();
type Config = z.infer<typeof configSchema>;

async function hardware(c: Config, catalog: string, now: number) {
  const raw = parseRawComputeSnapshots(await readBoundedJson(c.hardwareSnapshot, 480 * 1024 * 1024));
  const matches = raw.filter(s => s.kind === "gcp_machine_types").flatMap(snapshot => {
    const url = new URL(snapshot.url);
    if (url.origin !== "https://compute.googleapis.com" || !/^\/compute\/v1\/projects\/[^/]+\/(?:aggregated|zones\/[^/]+)\/machineTypes(?:\/[^/]+)?$/.test(url.pathname)) throw Error("Unrecognized native machine inventory endpoint.");
    return gcpMachineRows(snapshot).filter(row => row.zone === c.zone && row.machine.name === c.instanceType).map(row => ({ machine: row.machine, evidence: source(snapshot) }));
  });
  if (matches.length !== 1 || c.zone.slice(0, -2) !== c.region) throw Error("A unique native machine and exact region/zone are required.");
  const { machine, evidence } = matches[0]!;
  if (machine.isSharedCpu !== false) throw Error("This component formula requires dedicated vCPU quantities on a non-shared-core machine.");
  const age = now - Date.parse(evidence.retrievedAt);
  if (age < 0 || age >= c.maxAgeHours * 3_600_000) throw Error("The native machine evidence is stale or future-dated.");
  for await (const part of providerRegions(catalog, "gcp")) {
    if (part.region !== c.region) continue;
    const found = part.offers.find(o => o.zone === c.zone && o.instanceType === c.instanceType && o.offeringState === "offered");
    if (found && found.specSource.sha256 === evidence.sha256 && found.specSource.url === evidence.url && found.specSource.retrievedAt === evidence.retrievedAt &&
      found.vcpus === machine.guestCpus && found.memoryMiB === machine.memoryMb) return { machine, evidence };
  }
  throw Error("The published catalog does not confirm this native zonal hardware evidence.");
}

function verifyComponents(c: Config, machine: Record<string, unknown>) {
  const keys = new Set(c.components.map(p => p.key));
  if (keys.size !== c.components.length || new Set(c.components.map(p => p.sku)).size !== keys.size ||
      new Set(c.requiredComponents).size !== keys.size || c.requiredComponents.length !== keys.size || c.requiredComponents.some(key => !keys.has(key))) {
    throw Error("Required component, meter and key lists must be complete and unique.");
  }
  const expected = new Map([["cpu", ["h", String(machine.guestCpus)]], ["memory", ["GiBy.h", multiplyDecimal(String(machine.memoryMb), "0.0009765625")]]]);
  if (machine.accelerators !== undefined && !Array.isArray(machine.accelerators)) throw Error("Malformed native accelerator evidence.");
  for (const raw of machine.accelerators ?? []) {
    const accel = object(raw);
    if (typeof accel.guestAcceleratorType !== "string" || !positiveInteger(accel.guestAcceleratorCount)) throw Error("Incomplete native accelerator evidence.");
    const key = "accelerator/" + accel.guestAcceleratorType;
    if (expected.has(key)) throw Error("Repeated native accelerator specification.");
    expected.set(key, ["h", String(accel.guestAcceleratorCount)]);
  }
  const disk = c.components.find(p => p.key === "local-ssd");
  if (machine.bundledLocalSsds !== undefined || c.instanceType.endsWith("-lssd") || disk) {
    const partitions = positiveInteger(object(machine.bundledLocalSsds).partitionCount);
    if (!disk?.unitsPerPartitionHour || !partitions || !["GiBy.h", "GiBy.mo"].includes(disk.unit)) throw Error("Bundled SSD pricing requires a native partition count and explicit per-partition hourly conversion.");
    expected.set("local-ssd", [disk.unit, multiplyDecimal(String(partitions), disk.unitsPerPartitionHour)]);
  }
  for (const [key, [unit, quantity]] of expected) {
    const part = c.components.find(p => p.key === key);
    if (!part || part.unit !== unit || compareUsd(part.quantity, quantity!) !== 0) throw Error("Missing or incompatible native component quantity: " + key);
  }
}

export async function bindVmPrice(input: unknown, catalog: string, at = new Date().toISOString()) {
  const c = configSchema.parse(input), now = Date.parse(z.string().datetime({ offset: true }).parse(at));
  const { machine, evidence } = await hardware(c, catalog, now);
  verifyComponents(c, machine);
  const components = c.components.map(part => {
    const lookup = queryTariffs(c.db, { service: c.service, region: c.region, sku: part.sku, limit: 500 });
    const { rows, snapshot, nextAfterId } = lookup;
    if (snapshot?.provider !== "gcp" || rows.length !== 1 || nextAfterId !== null) throw Error("Missing or ambiguous native meter: " + part.key);
    const n = object(rows[0]!.native), category = object(n.category);
    const url = new URL(String(rows[0]!.source));
    if (url.origin !== "https://cloudbilling.googleapis.com" || url.pathname !== "/v1/services/" + c.service + "/skus" ||
        category.serviceDisplayName !== "Compute Engine" || category.usageType !== "OnDemand" || n.description !== part.description ||
        /sole tenancy|sole tenant|preemptible|commitment|\bspot\b/i.test(part.description)) throw Error("Meter is not the declared public shared-tenancy on-demand SKU: " + part.key);
    const [tariff] = bindCharges([{ db: c.db, provider: "gcp", region: c.region, service: c.service, sku: part.sku, key: part.key, unit: part.unit, maxAgeHours: c.maxAgeHours }], () => lookup);
    if (!tariff || tariff.tiers.length !== 1 || Date.parse(tariff.retrievedAt) > now || Date.parse(tariff.effectiveAt) > now || Date.parse(tariff.expiresAt) <= now) throw Error("VM component requires a current flat regional rate: " + part.key);
    const unitUsd = tariff.tiers[0]!.unitUsd;
    return { key: part.key, sku: part.sku, unit: part.unit, quantity: part.quantity, unitUsd, hourlyUsd: multiplyDecimal(part.quantity, unitUsd),
      source: tariff.source, retrievedAt: tariff.retrievedAt, effectiveAt: tariff.effectiveAt, expiresAt: tariff.expiresAt };
  });
  return [OptionSchema.parse({
    model: "on_demand", provider: c.provider, region: c.region, zone: c.zone, instanceType: c.instanceType, id: "components/" + c.instanceType,
    source: evidence.url, retrievedAt: new Date(Math.min(Date.parse(evidence.retrievedAt), ...components.map(p => Date.parse(p.retrievedAt)))).toISOString(),
    effectiveAt: new Date(Math.max(...components.map(p => Date.parse(p.effectiveAt)))).toISOString(),
    expiresAt: new Date(Math.min(Date.parse(evidence.retrievedAt) + c.maxAgeHours * 3_600_000, ...components.map(p => Date.parse(p.expiresAt)))).toISOString(),
    hourlyUsd: components.reduce((sum, p) => addDecimal(sum, p.hourlyUsd), "0"), components,
  })];
}

async function main() {
  const { values: v } = parseArgs({ options: { config: { type: "string" }, catalog: { type: "string" }, out: { type: "string" } } });
  if (!v.config || !v.catalog || !v.out) throw Error("Use --config binding.json --catalog catalog.sqlite --out new-options.json.");
  const options = await bindVmPrice(await readBoundedJson(v.config, 1024 * 1024), v.catalog);
  await writeFile(v.out, JSON.stringify(options, null, 2) + "\n", { flag: "wx", mode: 0o600 });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error instanceof Error ? error.message : "VM binding failed."); process.exitCode = 1; });
}
