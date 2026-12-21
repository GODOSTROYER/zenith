import { decimalText, decimalUnits, resolvePrice, type PriceCandidate } from "./normalize-common";
import type { ComputeOffer } from "./types";

// Labels come from Google Cloud's On-Demand Compute, C2 and Axion SKU groups.
// https://cloud.google.com/skus/sku-groups/on-demand-compute-in-india
// https://cloud.google.com/skus/sku-groups/on-demand-c2-vms
// https://cloud.google.com/skus/sku-groups/google-axion-on-demand-vms
const predefined = new Map(Object.entries({
  e2: "E2 Instance", n1: "N1 Predefined Instance", n2: "N2 Instance", n2d: "N2D AMD Instance",
  t2d: "T2D AMD Instance", t2a: "T2A Arm Instance", c2: "Compute optimized", c2d: "C2D AMD Instance",
  c3: "C3 Instance", c3d: "C3D Instance", c4: "C4 Instance", c4a: "C4A Arm Instance",
  c4d: "C4D Instance", n4: "N4 Instance", n4a: "N4A Instance", n4d: "N4D Instance",
}));
const custom = new Map(Object.entries({
  n1: "Custom", e2: "E2 Custom", n2: "N2 Custom", n2d: "N2D AMD Custom",
  n4: "N4 Custom", n4a: "N4A Custom", n4d: "N4D Custom",
}));
const sharedBundles = new Map(Object.entries({
  "f1-micro": "Micro Instance with burstable CPU", "g1-small": "Small Instance with 1 VCPU",
}));

type Meter = { name: string; unit: "h" | "GiBy.h" };
const byLabel = new Map<string, Meter>();
function register(label: string, unit: Meter["unit"]) {
  byLabel.set(label.toLowerCase(), { name: label, unit });
}
function registerComponents(prefix: string) {
  register(`${prefix} Core`, "h");
  register(`${prefix} Ram`, "GiBy.h");
}
for (const label of predefined.values()) registerComponents(label);
for (const label of sharedBundles.values()) register(label, "h");
for (const [family, label] of custom) {
  registerComponents(`${label} Instance`);
  if (family !== "e2") register(extendedMemoryLabel(family, label), "GiBy.h");
}
function extendedMemoryLabel(family: string, label: string): string {
  return family.startsWith("n4") ? `${label} Extended Instance Ram` : `${label} Extended Ram`;
}

export function gcpMeter(description: string): Meter | undefined {
  const match = /^(.+?) running in .+$/i.exec(description);
  return match ? byLabel.get(match[1]!.toLowerCase()) : undefined;
}

interface Part {
  meter: string;
  /** Every quantity is expressed in 1/1024 of the SKU unit (vCPU-hour, VM-hour or GiB-hour). */
  quantity: bigint;
}

export function gcpPriceParts(type: string, vcpus: number, memoryMiB: number, shared: boolean): Part[] | undefined {
  const bundle = sharedBundles.get(type);
  if (bundle) return [{ meter: bundle, quantity: 1024n }];
  if (shared) return undefined;
  const shape = /^(\w+)-(?:standard|highmem|highcpu)-(\d+)$/.exec(type);
  const prefix = shape && predefined.get(shape[1]!);
  if (prefix && Number(shape[2]) === vcpus) {
    return [{ meter: `${prefix} Core`, quantity: BigInt(vcpus) * 1024n }, { meter: `${prefix} Ram`, quantity: BigInt(memoryMiB) }];
  }
  // A custom type is quoted only when native machine evidence confirms the encoded shape.
  // https://cloud.google.com/compute/docs/instances/creating-instance-with-custom-machine-type
  const customShape = /^(?:(e2|n2|n2d|n4|n4d|n4a)-)?custom-(\d+)-(\d+)(-ext)?$/.exec(type);
  if (!customShape || Number(customShape[2]) !== vcpus || Number(customShape[3]) !== memoryMiB) return undefined;
  const family = customShape[1] ?? "n1";
  const label = custom.get(family)!;
  const limitMiB = BigInt(vcpus) * (family === "n1" ? 6656n : 8192n);
  const memory = BigInt(memoryMiB);
  const extended = memory > limitMiB;
  if (extended !== Boolean(customShape[4]) || (extended && family === "e2")) return undefined;
  const parts = [
    { meter: `${label} Instance Core`, quantity: BigInt(vcpus) * 1024n },
    { meter: `${label} Instance Ram`, quantity: extended ? limitMiB : memory },
  ];
  if (extended) parts.push({ meter: extendedMemoryLabel(family, label), quantity: memory - limitMiB });
  return parts;
}

export function composeGcpPrice(region: string, parts: Part[], prices: ReadonlyMap<string, PriceCandidate[]>, warnings: string[]): ComputeOffer["price"] {
  const components: NonNullable<ComputeOffer["price"]>[] = [];
  let numerator = 0n;
  for (const part of parts) {
    const { price, warning } = resolvePrice(prices.get(`${region}:${part.meter}`) ?? []);
    if (!price) {
      warnings.push(`${part.meter}: ${warning ?? "No current hourly rate."}`);
      continue;
    }
    components.push(price);
    numerator += decimalUnits(price.hourlyUsd)! * part.quantity;
  }
  if (components.length !== parts.length) return null;
  if (numerator % 1024n) {
    warnings.push("The composed price exceeds supported decimal precision and could not be represented exactly.");
    return null;
  }
  if (components.length === 1) return components[0]!;
  // Measure freshness from the oldest input and applicability from the newest effective date.
  const source = components.map(part => part.source).reduce((a, b) => Date.parse(a.retrievedAt) <= Date.parse(b.retrievedAt) ? a : b);
  const effectiveAt = components.flatMap(part => part.effectiveAt ?? []).sort().at(-1);
  warnings.push(`Composed from ${components.map((part, i) => `${parts[i]!.meter} SKU ${part.nativeSku} (snapshot ${part.source.sha256})`).join(", ")}.`);
  return { hourlyUsd: decimalText(numerator / 1024n), source, nativeSku: components.map(part => part.nativeSku).join("+"), ...(effectiveAt ? { effectiveAt } : {}) };
}
