import { describe, expect, it } from "vitest";
import { GcpCustomWorkloadSchema, planGcpCustomTargets, recordGcpCustomSeries, type GcpCustomAvailability, type GcpCustomWorkload } from "@/lib/compute-catalog/gcp-custom-shapes";

const zone = "europe-west4-b";
const availability: GcpCustomAvailability = new Map();
for (const type of ["n2-standard-2", "e2-highmem-4", "n4a-standard-1", "a3-highgpu-8g"]) recordGcpCustomSeries(availability, zone, type);
const plan = (workload: GcpCustomWorkload) => planGcpCustomTargets(availability, [workload]).targets.map(t => t.split("/")[1]);

describe("custom machine discovery from numerical workload bounds", () => {
  it("derives an exact odd-CPU ARM shape and excludes unsupported exact combinations", () => {
    expect(plan({ vcpus: { min: 7, max: 7 }, memoryMiB: { min: 15104, max: 15104 } })).toEqual(["n4a-custom-7-15104"]);
    expect(plan({ vcpus: { min: 7, max: 7 }, memoryMiB: { min: 15105, max: 15105 } })).toEqual([]);
    expect(plan({ vcpus: { min: 1000 }, memoryMiB: { min: 1 } })).toEqual([]);
  });

  it("evaluates higher CPU counts that exchange extended memory for standard memory", () => {
    const workload = { vcpus: { min: 3 }, memoryMiB: { min: 38 * 1024 }, series: ["n2", "e2"] } satisfies GcpCustomWorkload;
    expect(plan(workload)).toEqual(["e2-custom-6-38912", "n2-custom-4-38912-ext", "n2-custom-6-38912"]);
    expect(plan({ ...workload, vcpus: { min: 3, max: 4 } })).toEqual(["n2-custom-4-38912-ext"]);
    expect(plan({ ...workload, zones: ["us-central1-a"] })).toEqual([]);
  });

  it("honors each family's CPU granularity, absolute memory limit, rounding and exact upper bounds", () => {
    const inventory: GcpCustomAvailability = new Map();
    for (const family of ["n1", "n2", "n2d", "n4", "n4d", "n4a", "e2"]) recordGcpCustomSeries(inventory, zone, family + "-standard-4");
    const names = (workload: GcpCustomWorkload) => planGcpCustomTargets(inventory, [workload]).targets.map(t => t.split("/")[1]);
    expect(names({ vcpus: { min: 34, max: 34 }, memoryMiB: { min: 78001, max: 78336 } })).toEqual(["custom-34-78080", "n4-custom-34-78080", "n4a-custom-34-78080"]);
    expect(names({ vcpus: { min: 48, max: 48 }, memoryMiB: { min: 820 * 1024 } })).toEqual(["n2-custom-48-839680-ext"]);
    expect(names({ vcpus: { max: 1 }, memoryMiB: { max: 1023 } })).toEqual([]);
  });

  it("deduplicates workloads, skips known targets, and makes bounded output explicit", () => {
    const work: GcpCustomWorkload = { vcpus: { min: 2, max: 8 }, memoryMiB: { min: 4096 }, series: ["n2"] };
    const first = planGcpCustomTargets(availability, [work, work], { limit: 2 });
    expect(first).toEqual({ targets: [zone + "/n2-custom-2-4096", zone + "/n2-custom-4-4096"], truncated: true });
    expect(planGcpCustomTargets(availability, [work], { limit: 2, exclude: new Set(first.targets) })).toEqual({
      targets: [zone + "/n2-custom-6-4096", zone + "/n2-custom-8-4096"], truncated: false,
    });
    expect(GcpCustomWorkloadSchema.safeParse({ vcpus: { min: 9, max: 2 }, memoryMiB: { min: 100 } }).success).toBe(false);
  });
});
