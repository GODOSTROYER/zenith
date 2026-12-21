import { z } from "zod";

export const GcpCustomSeriesSchema = z.enum(["n1", "e2", "n2", "n2d", "n4", "n4d", "n4a"]);
export type GcpCustomSeries = z.infer<typeof GcpCustomSeriesSchema>;
export type GcpCustomAvailability = Map<string, Set<GcpCustomSeries>>;
const zoneName = /^[a-z][a-z0-9-]*\d-[a-z]$/;
function bounds(cap: number) {
  const value = z.number().int().positive().max(cap);
  return z.object({ min: value.optional(), max: value.optional() }).strict().refine(
    b => (b.min !== undefined || b.max !== undefined) && (b.min ?? 1) <= (b.max ?? cap),
    "A size dimension needs at least one bound, with min <= max.",
  );
}
export const GcpCustomWorkloadSchema = z.object({
  vcpus: bounds(1_048_576), memoryMiB: bounds(10_000_000_000),
  zones: z.array(z.string().max(64).regex(zoneName)).min(1).max(1000).optional(),
  series: z.array(GcpCustomSeriesSchema).min(1).max(7).optional(),
}).strict();
export type GcpCustomWorkload = z.infer<typeof GcpCustomWorkloadSchema>;
export const GcpCustomWorkloadsSchema = z.array(GcpCustomWorkloadSchema).min(1).max(64);
export const MAX_GCP_CUSTOM_TARGETS = 1000;

const customSeries = new Set<string>(GcpCustomSeriesSchema.options);
function isCustomSeries(prefix: string): prefix is GcpCustomSeries { return customSeries.has(prefix); }

export function recordGcpCustomSeries(index: GcpCustomAvailability, zone: string, instanceType: string): void {
  const prefix = instanceType.split("-", 1)[0];
  const series = prefix === "custom" ? "n1" : prefix;
  if (!isCustomSeries(series) || !zoneName.test(zone)) return;
  const present = index.get(zone) ?? new Set<GcpCustomSeries>();
  present.add(series);
  index.set(zone, present);
}

const sequence = (first: number, last: number, step: number) =>
  Array.from({ length: Math.floor((last - first) / step) + 1 }, (_, i) => first + i * step);
const amdCpuCounts = [2, 4, 8, 16, 32, 48, 64, 80, 96];
// Published general-purpose, full-vCPU custom series. Documented GB/MB here are GiB/MiB.
// https://docs.cloud.google.com/compute/docs/instances/creating-instance-with-custom-machine-type#limitations
const rules: Record<GcpCustomSeries, { cpus: number[]; minMiBPerCpu: number; baseMiBPerCpu: number; maxGiB: number }> = {
  n1: { cpus: [1, ...sequence(2, 96, 2)], minMiBPerCpu: 0.9 * 1024, baseMiBPerCpu: 6656, maxGiB: 624 },
  e2: { cpus: sequence(2, 32, 2), minMiBPerCpu: 512, baseMiBPerCpu: 8192, maxGiB: 256 },
  n2: { cpus: [...sequence(2, 32, 2), ...sequence(36, 80, 4)], minMiBPerCpu: 512, baseMiBPerCpu: 8192, maxGiB: 864 },
  n2d: { cpus: amdCpuCounts, minMiBPerCpu: 512, baseMiBPerCpu: 8192, maxGiB: 768 },
  n4: { cpus: sequence(2, 80, 2), minMiBPerCpu: 2048, baseMiBPerCpu: 8192, maxGiB: 640 },
  n4d: { cpus: amdCpuCounts, minMiBPerCpu: 512, baseMiBPerCpu: 8192, maxGiB: 768 },
  n4a: { cpus: sequence(1, 64, 1), minMiBPerCpu: 2048, baseMiBPerCpu: 8192, maxGiB: 512 },
};

function machineNames(series: GcpCustomSeries, workload: GcpCustomWorkload): string[] {
  const names: string[] = [];
  const rule = rules[series];
  for (const cpus of rule.cpus) {
    if (cpus < (workload.vcpus.min ?? 1) || cpus > (workload.vcpus.max ?? Infinity)) continue;
    const minMiB = series === "n1" && cpus <= 2 ? cpus * 1024 : cpus * rule.minMiBPerCpu;
    const memory = Math.ceil(Math.max(workload.memoryMiB.min ?? 1, minMiB) / 256) * 256;
    if (memory > Math.min(workload.memoryMiB.max ?? Infinity, rule.maxGiB * 1024)) continue;
    const extended = memory > cpus * rule.baseMiBPerCpu;
    if (extended && series === "e2") continue;
    names.push((series === "n1" ? "" : series + "-") + "custom-" + cpus + "-" + memory + (extended ? "-ext" : ""));
    // With only a CPU floor, larger standard shapes consume at least as many billed CPUs and
    // memory. Extended shapes can instead trade extra CPU for less premium memory.
    if (!extended && workload.vcpus.max === undefined) break;
  }
  return names;
}

/** Derive names to confirm with machineTypes.get. These names carry no price or offering evidence. */
export function planGcpCustomTargets(availability: GcpCustomAvailability, workloads: readonly GcpCustomWorkload[],
  { limit = MAX_GCP_CUSTOM_TARGETS, exclude, include }: { limit?: number; exclude?: ReadonlySet<string>; include?: ReadonlySet<string> } = {},
): { targets: string[]; truncated: boolean } {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_GCP_CUSTOM_TARGETS) throw Error("Invalid custom-machine discovery limit.");
  const requested = workloads.map(workload => ({
    zones: workload.zones && new Set(workload.zones),
    machines: new Map((workload.series ?? GcpCustomSeriesSchema.options).map(series => [series, machineNames(series, workload)])),
  }));
  const targets = new Set<string>();
  for (const [zone, series] of [...availability].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    const zoneTargets = new Set<string>();
    for (const { zones, machines } of requested) {
      if (zones && !zones.has(zone)) continue;
      for (const family of series) for (const type of machines.get(family) ?? []) zoneTargets.add(zone + "/" + type);
    }
    for (const target of [...zoneTargets].sort()) {
      if (exclude?.has(target) || (include && !include.has(target))) continue;
      if (targets.size >= limit) return { targets: [...targets], truncated: true };
      targets.add(target);
    }
  }
  return { targets: [...targets], truncated: false };
}


/** Reserve the fixed lookup budget for configured native names and workload probes first. */
export function selectGcpCustomLookups(known: ReadonlySet<string>, configured: readonly string[], planned: readonly string[], queued: readonly string[]) {
  const targets = new Set([...configured, ...planned].filter(target => !known.has(target)));
  if (targets.size > MAX_GCP_CUSTOM_TARGETS) throw Error("GCP custom discovery exceeds 1,000 zonal lookups. Narrow the workload CPU bounds, zones or series.");
  const deferred: string[] = [];
  for (const target of new Set([...queued].sort())) {
    if (known.has(target) || targets.has(target)) continue;
    if (targets.size < MAX_GCP_CUSTOM_TARGETS) targets.add(target);
    else deferred.push(target);
  }
  return { targets: [...targets].sort(), deferred };
}
