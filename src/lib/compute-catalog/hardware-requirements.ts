import { z } from "zod";
import { isPublicHardwareKey, normalizeGpuModel } from "./hardware";
import type { ComputeOffer } from "./types";

function rangeSchema(number: z.ZodNumber) {
  return z.object({ min: number.optional(), max: number.optional() }).strict().refine(
    range => (range.min !== undefined || range.max !== undefined) && (range.min === undefined || range.max === undefined || range.min <= range.max),
    "Supply at least one inclusive bound, with min no larger than max.",
  );
}
const NumberRange = rangeSchema(z.number().finite().min(0).max(Number.MAX_SAFE_INTEGER));
const CountRange = rangeSchema(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER));
const PositiveCountRange = rangeSchema(z.number().int().positive().max(Number.MAX_SAFE_INTEGER));
const Name = z.string().trim().min(1).max(256).regex(/^[^\u0000-\u001f\u007f]+$/);
const CapabilityName = z.string().refine(isPublicHardwareKey, "Invalid public hardware capability name.");
const NativeNumber = z.number().finite().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const NativeRules = z.unknown().refine(
  input => typeof input === "object" && input !== null && Object.keys(input).length <= 32 && !Object.hasOwn(input, "__proto__"),
  "Supply up to 32 named native capability conditions.",
).pipe(z.record(CapabilityName, z.union([z.boolean(), Name, NativeNumber, rangeSchema(NativeNumber)])));
const ProviderAlternatives = z.object({ aws: NativeRules.optional(), azure: NativeRules.optional(), gcp: NativeRules.optional() }).strict()
  .refine(map => Object.keys(map).length > 0, "Choose at least one provider alternative.");
const GpuDevice = z.object({
  models: z.array(Name).min(1).max(32).optional(),
  memoryMiB: PositiveCountRange.optional(),
  count: PositiveCountRange.optional(),
}).strict().refine(device => device.models !== undefined || device.memoryMiB !== undefined, "Select a GPU model or a per-device memory requirement.");

export const HardwareRequirementsSchema = z.object({
  vcpus: rangeSchema(z.number().int().positive().max(1_048_576)).optional(),
  memoryMiB: rangeSchema(z.number().int().positive().max(10_000_000_000)).optional(),
  physicalCores: PositiveCountRange.optional(),
  cpuModes: z.array(z.enum(["sustained", "burstable", "shared"])).min(1).max(3).optional(),
  gpus: NumberRange.optional(),
  gpuDevice: GpuDevice.optional(),
  localStorageBytes: CountRange.optional(),
  networkBaselineGbps: NumberRange.optional(),
  maxNetworkInterfaces: CountRange.optional(),
  maxDataDisks: CountRange.optional(),
  providerCapabilities: ProviderAlternatives.optional(),
}).strict();

type Bounds = z.infer<typeof NumberRange>;
type Requirements = z.infer<typeof HardwareRequirementsSchema>;
type Reject = (code: "hardware_mismatch" | "hardware_unverified" | "provider_hardware_not_allowed", reason: string) => void;

const measuredFields = ["vcpus", "memoryMiB", "physicalCores", "gpus", "localStorageBytes", "networkBaselineGbps", "maxNetworkInterfaces", "maxDataDisks"] as const;

function within(value: number, range: Bounds): boolean {
  return (range.min === undefined || value >= range.min) && (range.max === undefined || value <= range.max);
}

function boundsDescription(range: Bounds): string {
  if (range.min === range.max) return "exactly " + range.min;
  if (range.min === undefined) return "at most " + range.max;
  return range.max === undefined ? "at least " + range.min : range.min + " through " + range.max;
}

/** A device's count, model and memory must jointly satisfy the same requirement. */
function checkGpuDevices(offer: ComputeOffer, requirement: NonNullable<Requirements["gpuDevice"]>, models: Set<string> | undefined, reject: Reject) {
  const inventory = offer.hardware;
  let matching = 0;
  let nonmatching = 0;
  let listed = 0;
  for (const device of inventory?.gpuDevices ?? []) {
    listed += device.count;
    if ((models && !models.has(normalizeGpuModel(device.model))) ||
        (requirement.memoryMiB && device.memoryMiB !== undefined && !within(device.memoryMiB, requirement.memoryMiB))) {
      nonmatching += device.count;
    } else if (!requirement.memoryMiB || device.memoryMiB !== undefined) {
      matching += device.count;
    }
  }
  const total = inventory?.gpus;
  if (total !== undefined && total < listed) {
    reject("hardware_unverified", "hardware_unverified: GPU device records exceed the reported GPU count.");
    return;
  }
  // Unidentified devices may satisfy the condition. An upper limit needs proof
  // that they cannot take the matching count above it.
  const possible = total === undefined ? Infinity : total - nonmatching;
  const min = requirement.count?.min ?? 1;
  const max = requirement.count?.max ?? Infinity;
  if (possible < min || matching > max) {
    reject("hardware_mismatch", "hardware_mismatch: GPU devices cannot meet the requested model, per-device memory and count together.");
  } else if (matching < min || possible > max) {
    reject("hardware_unverified", "hardware_unverified: GPU model, per-device memory or count evidence is insufficient.");
  }
}

/** Compile request-side lookups once. Every offer retains its own provider and evidence. */
export function hardwareMatcher(requirement: Requirements) {
  const ranges = measuredFields.flatMap(field => requirement[field] ? [{ field, range: requirement[field]! }] : []);
  const gpuModels = requirement.gpuDevice?.models && new Set(requirement.gpuDevice.models.map(normalizeGpuModel));
  const alternatives = requirement.providerCapabilities;
  return (offer: ComputeOffer, reject: Reject) => {
    for (const { field, range } of ranges) {
      const value = field === "vcpus" || field === "memoryMiB" ? offer[field] : offer.hardware?.[field];
      if (field === "localStorageBytes" && value === undefined && offer.hardware?.localStorageAtLeastBytes !== undefined) {
        const lower = offer.hardware.localStorageAtLeastBytes;
        if (range.max !== undefined && lower > range.max) {
          reject("hardware_mismatch", "hardware_mismatch: known local storage already exceeds the requested maximum.");
        } else if (range.max !== undefined || (range.min !== undefined && lower < range.min)) {
          reject("hardware_unverified", "hardware_unverified: a lower bound on local storage cannot establish the requested total.");
        }
      } else if (value === undefined || !Number.isFinite(value)) {
        reject("hardware_unverified", "hardware_unverified: no verified " + field + " value.");
      } else if (!within(value, range)) {
        reject("hardware_mismatch", "hardware_mismatch: " + field + " must be " + boundsDescription(range) + ", observed " + value + ".");
      }
    }
    if (requirement.cpuModes && (offer.cpuMode === "unknown" || !requirement.cpuModes.includes(offer.cpuMode))) {
      reject(offer.cpuMode === "unknown" ? "hardware_unverified" : "hardware_mismatch", "CPU mode " + offer.cpuMode + " does not establish the requested CPU behavior.");
    }
    if (requirement.gpuDevice) checkGpuDevices(offer, requirement.gpuDevice, gpuModels, reject);
    if (!alternatives) return;
    const branch = offer.provider === "aws" || offer.provider === "gcp" || offer.provider === "azure" ? alternatives[offer.provider] : undefined;
    if (!branch) {
      reject("provider_hardware_not_allowed", "provider_hardware_not_allowed: no native capability alternative for " + offer.provider + ".");
      return;
    }
    const native = offer.hardware?.native;
    for (const [name, rule] of Object.entries(branch)) {
      const value = native && Object.hasOwn(native, name) ? native[name] : undefined;
      if (value === undefined) {
        reject("hardware_unverified", "hardware_unverified: " + offer.provider + " has no verified native capability " + name + ".");
      } else if (typeof rule === "object" ? typeof value !== "number" || !within(value, rule) : value !== rule) {
        reject("hardware_mismatch", "hardware_mismatch: observed " + offer.provider + " capability " + name + "=" + JSON.stringify(value) + " does not meet " + JSON.stringify(rule) + ".");
      }
    }
  };
}
