import { gcpHardware } from "./hardware";
import type { ComputeOffer, RawComputeSnapshot } from "./types";
import { architecture, effectiveTime, googleMoney, isFutureOrInvalid, object, offerId, positiveInteger, rows, source, text, type ObjectValue, type PriceCandidate, type ProviderNormalization } from "./normalize-common";

import { gcpMachineResource } from "./gcp-machine";
import { composeGcpPrice, gcpMeter, gcpPriceParts } from "./gcp-meters";

export function gcpMachineRows(snapshot: RawComputeSnapshot): { machine: ObjectValue; zone?: string }[] {
  const data = object(snapshot.data);
  const warning = object(data.warning);
  if (warning.code && warning.code !== "NO_RESULTS_ON_PAGE") throw new Error(`Incomplete GCP machine inventory: ${String(warning.code)}.`);
  const single = gcpMachineResource(snapshot.url, data);
  if (single) return [single];
  if (Array.isArray(data.items)) {
    const pathZone = new URL(snapshot.url).pathname.match(/\/zones\/([^/]+)\/machineTypes\/?$/)?.[1];
    return rows(data.items).map(machine => ({ machine, zone: text(machine.zone)?.split("/").at(-1) ?? pathZone }));
  }
  if (data.items !== undefined && (!data.items || typeof data.items !== "object")) throw new Error("GCP machine type snapshots require an aggregated items object or a zonal items array.");
  if (data.items === undefined) {
    // Native APIs omit an empty repeated field. An explicit list kind distinguishes that from malformed input.
    if (data.kind === "compute#machineTypeList" || data.kind === "compute#machineTypeAggregatedList") return [];
    throw new Error("GCP machine type snapshot has no native items collection.");
  }
  const result: { machine: ObjectValue; zone?: string }[] = [];
  for (const [scope, scopedValue] of Object.entries(object(data.items))) {
    const scoped = object(scopedValue);
    const warning = object(scoped.warning);
    if (warning.code && warning.code !== "NO_RESULTS_ON_PAGE") throw new Error(`Incomplete GCP machine inventory: ${String(warning.code)}.`);
    if (scoped.machineTypes !== undefined && !Array.isArray(scoped.machineTypes)) throw new Error("GCP scope machineTypes must be an array.");
    const scopeZone = scope.startsWith("zones/") ? scope.slice(6) : undefined;
    for (const machine of rows(scoped.machineTypes)) result.push({ machine, zone: text(machine.zone)?.split("/").at(-1) ?? scopeZone });
  }
  return result;
}

/** Native machine types are retained even when their billing composition is not implemented. */
export function normalizeGcpSnapshots(snapshots: readonly RawComputeSnapshot[], asOf: string): ProviderNormalization {
  const prices = new Map<string, PriceCandidate[]>();
  const warnings: string[] = [];
  let unsupportedPrices = 0;
  for (const snapshot of snapshots.filter(s => s.kind === "gcp_skus")) {
    const data = object(snapshot.data);
    if (!Array.isArray(data.skus)) throw new Error("GCP billing snapshots require a native skus array.");
    const evidence = source(snapshot);
    for (const sku of rows(data.skus)) {
      const category = object(sku.category);
      if (category.usageType !== "OnDemand" || category.serviceDisplayName !== "Compute Engine" || category.resourceFamily !== "Compute") continue;
      const meter = gcpMeter(text(sku.description) ?? "");
      if (!meter) continue;
      const nativeSku = text(sku.skuId) ?? text(sku.name)?.split("/").at(-1);
      const regions = Array.isArray(sku.serviceRegions) ? sku.serviceRegions.filter((r): r is string => typeof r === "string" && r.length > 0) : [];
      if (!nativeSku || !regions.length) { unsupportedPrices++; continue; }
      for (const pricingInfo of rows(sku.pricingInfo)) {
        if (isFutureOrInvalid(pricingInfo.effectiveTime, asOf)) continue;
        const expression = object(pricingInfo.pricingExpression);
        const tiers = rows(expression.tieredRates);
        const amount = tiers.length === 1 ? googleMoney(tiers[0]!.unitPrice) : undefined;
        const supported = expression.usageUnit === meter.unit && tiers.length === 1 && Number(tiers[0]!.startUsageAmount ?? 0) === 0 && amount !== undefined;
        if (!supported) unsupportedPrices++;
        const effectiveAt = effectiveTime(pricingInfo.effectiveTime, asOf);
        const candidate: PriceCandidate = { amount: supported ? amount! : null, source: evidence, nativeSku, ...(effectiveAt ? { effectiveAt } : {}) };
        for (const region of regions) {
          if (snapshot.region && region !== snapshot.region) continue;
          const key = `${region}:${meter.name}`;
          const candidates = prices.get(key) ?? [];
          candidates.push(candidate);
          prices.set(key, candidates);
        }
      }
    }
  }

  const offers: ComputeOffer[] = [];
  let invalidShapes = 0;
  let unsupportedCompositions = 0;
  for (const snapshot of snapshots.filter(s => s.kind === "gcp_machine_types")) {
    const evidence = source(snapshot);
    const data = object(snapshot.data);
    if (Array.isArray(data.unreachables) && data.unreachables.length) throw new Error("GCP machine inventory has unreachable scopes; import a complete successful result.");
    for (const { machine, zone } of gcpMachineRows(snapshot)) {
      const instanceType = text(machine.name);
      const vcpus = positiveInteger(machine.guestCpus);
      const memoryMiB = positiveInteger(machine.memoryMb);
      const region = zone?.match(/^(.+\d)-[a-z]$/)?.[1];
      if (!instanceType || !vcpus || !memoryMiB || !region || !zone) { invalidShapes++; continue; }
      if (snapshot.region && snapshot.region !== region) throw new Error("GCP machine region does not match its snapshot scope.");
      const shared = machine.isSharedCpu === true || /^(?:e2-(?:micro|small|medium)|f1-micro|g1-small)$/.test(instanceType);
      const cpuMode = shared ? "shared" as const : machine.isSharedCpu === false ? "sustained" as const : "unknown" as const;
      const offerWarnings: string[] = [];
      const deprecatedState = text(object(machine.deprecated).state);
      if (deprecatedState && deprecatedState !== "ACTIVE") offerWarnings.push(`The imported machine type has deprecation state ${deprecatedState}.`);
      let price: ComputeOffer["price"] = null;
      // Accelerator-equipped and mandatory local-SSD variants require additional billable components.
      const accelerators = machine.accelerators;
      const parts = machine.bundledLocalSsds === undefined && (accelerators === undefined || (Array.isArray(accelerators) && !accelerators.length))
        ? gcpPriceParts(instanceType, vcpus, memoryMiB, shared) : undefined;
      if (parts) {
        price = composeGcpPrice(region, parts, prices, offerWarnings);
      } else {
        unsupportedCompositions++;
        offerWarnings.push("This machine type has no supported complete billing composition.");
      }
      const arch = architecture(machine.architecture);
      if (arch === "unknown") offerWarnings.push("CPU architecture is not established by the supplied machine metadata.");
      if (cpuMode === "unknown") offerWarnings.push("CPU sharing behavior is not established by the supplied machine metadata.");
      const hardware = gcpHardware(machine);
      offers.push({
        id: offerId("gcp", region, instanceType, zone), provider: "gcp", region, zone, instanceType,
        ...(hardware ? { hardware } : {}), vcpus, memoryMiB, architecture: arch, cpuMode, operatingSystem: "linux", tenancy: "shared", purchaseModel: "on_demand",
        price, specSource: evidence, offeringState: deprecatedState === "OBSOLETE" || deprecatedState === "DELETED" ? "catalog_only" : "offered", warnings: offerWarnings,
      });
    }
  }
  if (invalidShapes) warnings.push(`${invalidShapes} GCP records lacked supported CPU, memory, type, or zone fields and could not produce a comparable shape.`);
  if (unsupportedPrices) warnings.push(`${unsupportedPrices} GCP component price versions used unsupported currencies, units, tiers, or amounts and were not treated as free.`);
  if (unsupportedCompositions) warnings.push(`${unsupportedCompositions} native GCP offers have an unsupported billing composition and remain unpriced.`);
  if (!snapshots.some(s => s.kind === "gcp_machine_types") && snapshots.some(s => s.kind === "gcp_skus")) warnings.push("GCP billing SKUs contain no authoritative machine inventory; import machineTypes to construct offers.");
  return { offers, warnings };
}
