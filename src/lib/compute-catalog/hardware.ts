import { object, type ObjectValue } from "./normalize-common";
import type { ComputeHardware, NativeHardwareValue } from "./types";

/** The spelling of the same model can differ in EC2 and GCE. Preserve model/VRAM/partition suffixes. */
export function normalizeGpuModel(value: string): string {
  let model = value.toLowerCase().trim().replace(/[ _]+/g, "-").replace(/^nvidia-tesla-/, "nvidia-");
  if (model.startsWith("tesla-")) model = "nvidia-" + model.slice(6);
  if (/^(?:k80|p4|p100|v100|t4|a10g?|a100|l4|l40s|h100|h200|b200|b300)$/.test(model)) return "nvidia-" + model;
  return model;
}

function number(value: unknown): number | undefined {
  if (typeof value !== "number" && !(typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value))) return;
  const result = Number(value);
  return Number.isFinite(result) && result >= 0 && result <= Number.MAX_SAFE_INTEGER ? result : undefined;
}
function integer(value: unknown): number | undefined {
  const result = number(value);
  return Number.isSafeInteger(result) ? result : undefined;
}
function label(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() : undefined;
}

export const MAX_NATIVE_HARDWARE_FACTS = 128;
export function isPublicHardwareKey(key: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(key) || Object.hasOwn(Object.prototype, key) || key === "prototype") return false;
  const normalized = key.replace(/[_.-]/g, "").toLowerCase();
  return !/token|secret|password|credential|signature|authorization|assertion|apikey|accesskey|privatekey|connectionstring/.test(normalized) &&
    !/^(?:key|sig|code|auth|bearer)$/.test(normalized);
}

function nativeFacts(fields: ObjectValue): Record<string, NativeHardwareValue> | undefined {
  const out: Record<string, NativeHardwareValue> = {};
  let count = 0;
  for (const key of Object.keys(fields).sort()) {
    if (!isPublicHardwareKey(key)) continue;
    const value = fields[key];
    if (typeof value === "boolean") out[key] = value;
    else if (typeof value === "string" && /^(?:true|false)$/i.test(value)) out[key] = value.toLowerCase() === "true";
    else if ((typeof value === "number" || typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value)) &&
      Number.isFinite(Number(value)) && Math.abs(Number(value)) <= Number.MAX_SAFE_INTEGER) out[key] = Number(value);
    else {
      const text = label(value);
      if (!text) continue;
      out[key] = text;
    }
    if (++count === MAX_NATIVE_HARDWARE_FACTS) break;
  }
  return count ? out : undefined;
}
function compact(fields: ComputeHardware): ComputeHardware | undefined {
  return Object.values(fields).some(v => v !== undefined)
    ? Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) : undefined;
}

type GpuDevice = NonNullable<ComputeHardware["gpuDevices"]>[number];

function orderedDevices(devices: GpuDevice[]): GpuDevice[] {
  return devices.sort((a, b) => a.model.localeCompare(b.model) || (a.memoryMiB ?? 0) - (b.memoryMiB ?? 0) || a.count - b.count);
}

function awsGpu(gpuInfo: ObjectValue): Pick<ComputeHardware, "gpus" | "gpuDevices"> {
  if (!Array.isArray(gpuInfo.Gpus) || gpuInfo.Gpus.length > 128) return {};
  const devices: GpuDevice[] = [];
  let count = 0;
  for (const raw of gpuInfo.Gpus) {
    const gpu = object(raw);
    const partition = number(gpu.GpuPartitionSize);
    // A fractional GPU may expose a guest device without the physical card's memory.
    // Preserve its native partition metadata separately; its count cannot establish a whole GPU.
    if (gpu.GpuPartitionSize !== undefined && partition !== 1) return {};
    const qty = integer(gpu.Count);
    if (qty === undefined || qty <= 0) return {};
    count += qty;
    const name = label(gpu.Name);
    const maker = label(gpu.Manufacturer);
    if (name) {
      const model = normalizeGpuModel(maker && !name.toLowerCase().startsWith(maker.toLowerCase()) ? maker + " " + name : name);
      const memoryMiB = integer(object(gpu.MemoryInfo).SizeInMiB);
      if (model.length <= 256) devices.push({ model, count: qty, ...(memoryMiB !== undefined && memoryMiB > 0 ? { memoryMiB } : {}) });
    }
  }
  if (!Number.isSafeInteger(count)) return {};
  return { gpus: count, ...(devices.length ? { gpuDevices: orderedDevices(devices) } : {}) };
}

function baselineGbps(network: ObjectValue): number | undefined {
  const cards = network.NetworkCards;
  if (!Array.isArray(cards) || !cards.length || cards.length !== integer(network.MaximumNetworkCards)) return;
  const indices = new Set<number>();
  let baseline = 0;
  for (const raw of cards) {
    const card = object(raw);
    const index = integer(card.NetworkCardIndex);
    const rate = number(card.BaselineBandwidthInGbps);
    if (index === undefined || index >= cards.length || indices.has(index) || rate === undefined) return;
    indices.add(index);
    baseline += rate;
  }
  return number(baseline);
}

/** EC2 DescribeInstanceTypes. GB for instance-store media, MiB for device memory. */
export function awsHardware(item: ObjectValue): ComputeHardware | undefined {
  const cpu = object(item.VCpuInfo);
  const processor = object(item.ProcessorInfo);
  const network = object(item.NetworkInfo);
  const storage = object(item.InstanceStorageInfo);
  const ebs = object(item.EbsInfo);
  const gp = object(item.GpuInfo);
  const firstGpu = Array.isArray(gp.Gpus) && gp.Gpus.length === 1 ? object(gp.Gpus[0]) : {};
  const sizeGB = integer(storage.TotalSizeInGB);
  const localStorageBytes = item.InstanceStorageSupported === false
    ? sizeGB === undefined || sizeGB === 0 ? 0 : undefined
    : sizeGB === undefined ? undefined : integer(sizeGB * 1_000_000_000);
  return compact({
    physicalCores: integer(cpu.DefaultCores) || undefined,
    // DescribeInstanceTypes omits GpuInfo exactly when a type has no GPU. Only a
    // genuine type record (VCpuInfo present) turns that omission into zero.
    ...(item.GpuInfo === undefined && item.VCpuInfo !== undefined ? { gpus: 0 } : awsGpu(gp)), localStorageBytes,
    networkBaselineGbps: baselineGbps(network),
    maxNetworkInterfaces: integer(network.MaximumNetworkInterfaces),
    native: nativeFacts({
      EfaSupported: network.EfaSupported, EnaSupport: network.EnaSupport, EncryptionInTransitSupported: network.EncryptionInTransitSupported,
      MaximumNetworkCards: network.MaximumNetworkCards, EbsOptimizedSupport: ebs.EbsOptimizedSupport,
      BareMetal: item.BareMetal, Hypervisor: item.Hypervisor, InstanceStorageSupported: item.InstanceStorageSupported,
      InstanceStoreNvmeSupport: storage.NvmeSupport, ProcessorManufacturer: processor.Manufacturer,
      SustainedClockSpeedInGhz: processor.SustainedClockSpeedInGhz, DefaultThreadsPerCore: cpu.DefaultThreadsPerCore,
      GpuPartitionSize: firstGpu.GpuPartitionSize, LogicalGpuCount: firstGpu.LogicalGpuCount,
    }),
  });
}

function gcpGpu(accelerators: unknown): Pick<ComputeHardware, "gpus" | "gpuDevices"> {
  if (!Array.isArray(accelerators) || accelerators.length > 128) return {};
  const devices: GpuDevice[] = [];
  let count = 0;
  for (const raw of accelerators) {
    const accel = object(raw);
    const name = label(accel.guestAcceleratorType);
    const qty = integer(accel.guestAcceleratorCount);
    if (!name || qty === undefined || qty <= 0) return {};
    // Unknown accelerator types may describe TPUs or other hardware.
    // Only classify native GPU accelerator identifiers, never optional attachable accelerators.
    if (!/^nvidia-(?:tesla-)?(?:k80|p4|p100|v100|t4|a100|l4|l40s|h100|h200|b200|b300|gb200|gb300|rtx[a-z0-9-]*)(?:-|$)/i.test(name)) return {};
    devices.push({ model: normalizeGpuModel(name), count: qty });
    count += qty;
  }
  return Number.isSafeInteger(count) ? { gpus: count, ...(devices.length ? { gpuDevices: orderedDevices(devices) } : {}) } : {};
}

export function gcpHardware(machine: ObjectValue): ComputeHardware | undefined {
  const maxPersistentDisks = integer(machine.maximumPersistentDisks);
  const accel = Array.isArray(machine.accelerators) && machine.accelerators.length === 1 ? object(machine.accelerators[0]) : {};
  return compact({
    // machineTypes lists bundled accelerators only for accelerator-optimized
    // types; a genuine record (guestCpus present) without them has none.
    ...(machine.accelerators === undefined && machine.guestCpus !== undefined ? { gpus: 0 } : gcpGpu(machine.accelerators)),
    // Compute Engine's attached Persistent Disk limit includes the boot disk.
    maxDataDisks: maxPersistentDisks === undefined ? undefined : Math.max(0, maxPersistentDisks - 1),
    native: nativeFacts({
      guestAcceleratorType: accel.guestAcceleratorType, guestAcceleratorCount: accel.guestAcceleratorCount,
      isSharedCpu: machine.isSharedCpu, maximumPersistentDisks: machine.maximumPersistentDisks,
      maximumPersistentDisksSizeGb: machine.maximumPersistentDisksSizeGb, bundledLocalSsdPartitions: object(machine.bundledLocalSsds).partitionCount,
    }),
  });
}

/** Use ARM's effective zone capabilities after application of its zone overrides. */
export function azureHardware(caps: ObjectValue): ComputeHardware | undefined {
  const scsi = integer(caps.MaxResourceVolumeMB), nvme = integer(caps.NVMeDiskSizeInMiB);
  // The resource disk and NVMe store are distinct media; an explicitly malformed dimension makes the total unknown.
  const valid = (caps.MaxResourceVolumeMB === undefined || scsi !== undefined) && (caps.NVMeDiskSizeInMiB === undefined || nvme !== undefined);
  const combined = valid ? integer(((scsi ?? 0) + (nvme ?? 0)) * 1024 ** 2) : undefined;
  const localStorageBytes = scsi !== undefined && nvme !== undefined ? combined : undefined;
  const localStorageAtLeastBytes = localStorageBytes === undefined && combined ? combined : undefined;
  return compact({
    // Resource SKUs report a GPUs capability only for GPU sizes.
    gpus: caps.GPUs === undefined && caps.vCPUs !== undefined ? 0 : number(caps.GPUs), localStorageBytes, localStorageAtLeastBytes, maxDataDisks: integer(caps.MaxDataDiskCount),
    maxNetworkInterfaces: integer(caps.MaxNetworkInterfaces),
    native: nativeFacts(caps),
  });
}
