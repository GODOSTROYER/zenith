import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { awsHardware, azureHardware, gcpHardware, normalizeGpuModel } from "@/lib/compute-catalog/hardware";
import { normalizeComputeSnapshots } from "@/lib/compute-catalog/normalize";
import { publishIndexedCatalog, readIndexedCatalog } from "@/lib/compute-catalog/indexed-store";
import { parseComputeCatalog } from "@/lib/compute-catalog/store";
import type { RawComputeSnapshot } from "@/lib/compute-catalog/types";

const time = "2026-12-07T00:00:00Z";
const opts = { generatedAt: time, version: "hw" };
const aws: RawComputeSnapshot = {
  kind: "aws_instance_types", region: "us-west-2", retrievedAt: time,
  url: "https://ec2.us-west-2.amazonaws.com/?Action=DescribeInstanceTypes",
  data: { InstanceTypes: [{ InstanceType: "example.12xlarge", VCpuInfo: { DefaultVCpus: 48, DefaultCores: 24 },
    MemoryInfo: { SizeInMiB: 196608 }, BurstablePerformanceSupported: false, ProcessorInfo: { SupportedArchitectures: ["x86_64"] },
    NetworkInfo: { EfaSupported: false, MaximumNetworkInterfaces: 8, MaximumNetworkCards: 2,
      NetworkCards: [{ NetworkCardIndex: 0, BaselineBandwidthInGbps: 12.5, PeakBandwidthInGbps: 50 }, { NetworkCardIndex: 1, BaselineBandwidthInGbps: 12.5, PeakBandwidthInGbps: 50 }] },
    GpuInfo: { Gpus: [{ Name: "T4", Manufacturer: "NVIDIA", Count: 4, MemoryInfo: { SizeInMiB: 16384 } }] },
    InstanceStorageSupported: true, InstanceStorageInfo: { TotalSizeInGB: 1000 } }] },
};

describe("native hardware requirements evidence", () => {
  it("maps explicit EC2 units and inventory and preserves them in JSON and indexed catalogs", async () => {
    const catalog = normalizeComputeSnapshots([aws], opts);
    const hw = catalog.offers[0]!.hardware;
    expect(hw).toMatchObject({ physicalCores: 24, gpus: 4, gpuDevices: [{ model: "nvidia-t4", count: 4, memoryMiB: 16384 }],
      localStorageBytes: 1e12, networkBaselineGbps: 25, maxNetworkInterfaces: 8, native: { EfaSupported: false } });
    expect(parseComputeCatalog(JSON.parse(JSON.stringify(catalog))).offers[0]!.hardware).toEqual(hw);
    const directory = await mkdtemp(join(tmpdir(), "zenith-hardware-"));
    try {
      const file = join(directory, "catalog.sqlite");
      await publishIndexedCatalog([catalog], file, opts);
      expect(readIndexedCatalog(file).offers[0]!.hardware).toEqual(hw);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it("keeps omitted fields unknown and does not upgrade peak, partition or malformed evidence into guaranteed hardware", () => {
    expect(awsHardware({})).toBeUndefined();
    expect(awsHardware({ InstanceStorageSupported: false })).toMatchObject({ localStorageBytes: 0 });
    expect(awsHardware({ InstanceStorageSupported: false, InstanceStorageInfo: { TotalSizeInGB: 50 } })?.localStorageBytes).toBeUndefined();
    expect(awsHardware({ GpuInfo: { Gpus: [] } })).toMatchObject({ gpus: 0 });
    expect(awsHardware({ GpuInfo: { Gpus: [{ Name: "L4", Count: 1, GpuPartitionSize: 0.25 }] } })?.gpus).toBeUndefined();
    expect(awsHardware({ NetworkInfo: { MaximumNetworkCards: 2, NetworkCards: [{ NetworkCardIndex: 0, BaselineBandwidthInGbps: 50 }] } })?.networkBaselineGbps).toBeUndefined();
    expect(awsHardware({ NetworkInfo: { MaximumNetworkCards: 1, NetworkCards: [{ NetworkCardIndex: 0, PeakBandwidthInGbps: 50 }] } })?.networkBaselineGbps).toBeUndefined();
    expect(azureHardware({ MaxResourceVolumeMB: "" })?.localStorageBytes).toBeUndefined();
    expect(azureHardware({ MaxResourceVolumeMB: "1" })).toMatchObject({ localStorageAtLeastBytes: 1024 ** 2 });
    expect(azureHardware({ MaxResourceVolumeMB: "1" })?.localStorageBytes).toBeUndefined();
    expect(azureHardware({ MaxResourceVolumeMB: "0" })?.localStorageBytes).toBeUndefined();
    expect(azureHardware({ MaxResourceVolumeMB: "0", NVMeDiskSizeInMiB: "0" })?.localStorageBytes).toBe(0);
    expect(azureHardware({ MaxResourceVolumeMB: "2", NVMeDiskSizeInMiB: "bad" })?.localStorageBytes).toBeUndefined();
  });

  it("retains new public ARM scalar capabilities and bounds the set deterministically", () => {
    const valid = { FutureTier: "CapacityOptimized", FutureFlag: "FALSE", FutureLimit: "-1", TierRatio: "0.25" };
    const hw = azureHardware({ ...valid, Nested: { password: "test" }, Invalid: "\n", "Odd name": 7,
      Access_Key: "hidden", apiToken: "hidden", Constructor: undefined, constructor: "reserved", Huge: "x".repeat(257) });
    expect(hw?.native).toEqual({ FutureTier: "CapacityOptimized", FutureFlag: false, FutureLimit: -1, TierRatio: 0.25 });
    const many = Array.from({ length: 151 }, (_, i) => ["Public" + String(i).padStart(3, "0"), i]);
    const forward = azureHardware(Object.fromEntries(many))?.native;
    expect(Object.keys(forward!)).toHaveLength(128);
    expect(forward?.Public127).toBe(127);
    expect(azureHardware(Object.fromEntries(many.reverse()))?.native).toEqual(forward);
  });

  it("counts bundled Google GPUs and extra persistent disks from native fields and retains accelerator variants", () => {
    const hw = gcpHardware({ maximumPersistentDisks: 128, accelerators: [{ guestAcceleratorType: "nvidia-tesla-t4", guestAcceleratorCount: 4 }],
      bundledLocalSsds: { partitionCount: 2 }, isSharedCpu: false });
    expect(hw).toMatchObject({ gpus: 4, gpuDevices: [{ model: "nvidia-t4", count: 4 }], maxDataDisks: 127, native: { maximumPersistentDisks: 128, bundledLocalSsdPartitions: 2 } });
    expect(hw?.localStorageBytes).toBeUndefined();
    expect(normalizeGpuModel("a100")).not.toBe(normalizeGpuModel("nvidia-a100-80gb"));
    expect(gcpHardware({ accelerators: [{ guestAcceleratorType: "other-accelerator", guestAcceleratorCount: 1 }] })?.gpus).toBeUndefined();
    expect(gcpHardware({})).toBeUndefined();
    expect(gcpHardware({ accelerators: [] })).toEqual({ gpus: 0 });
  });

  it("uses zone-overridden Azure quantities and native booleans, retaining the native GPU count without guessing its model", () => {
    const snapshot: RawComputeSnapshot = {
      kind: "azure_resource_skus", retrievedAt: time, url: "https://management.azure.com/subscriptions/test/providers/Microsoft.Compute/skus",
      data: { value: [{ resourceType: "virtualMachines", name: "Standard_fixture", family: "standardNFamily", locations: ["eastus"], capabilities:
        Object.entries({ vCPUs: "8", MemoryGB: "64", GPUs: "1", MaxResourceVolumeMB: "65536", NVMeDiskSizeInMiB: "8192",
          MaxNetworkInterfaces: "4", MaxDataDiskCount: "8", AcceleratedNetworkingEnabled: "True" }).map(([name, value]) => ({ name, value })),
        locationInfo: [{ location: "eastus", zones: ["1", "2"], zoneDetails: [{ name: ["2"], capabilities: [{ name: "GPUs", value: "2" }] }] }] }] },
    };
    const offers = normalizeComputeSnapshots([snapshot], opts).offers;
    expect(offers.map(o => o.hardware?.gpus)).toEqual([1, 2]);
    expect(offers[0]?.hardware).toMatchObject({ maxNetworkInterfaces: 4, maxDataDisks: 8, localStorageBytes: 73728 * 1024 ** 2, native: { AcceleratedNetworkingEnabled: true } });
    expect(offers[0]?.hardware?.gpuDevices).toBeUndefined();
    const broken = structuredClone(snapshot);
    const sku = (broken.data as { value: { capabilities: unknown[] }[] }).value[0]!;
    sku.capabilities.push({ name: "GPUs", value: "99" });
    expect(() => normalizeComputeSnapshots([broken], opts)).toThrow(/conflicting azure capability/i);
  });

  it("validates hardware coherence, mapping provenance, and old catalogs without the optional block", () => {
    const catalog = normalizeComputeSnapshots([aws], opts);
    const offer = catalog.offers[0]!;
    const malformed = structuredClone(catalog);
    malformed.offers[0]!.hardware!.gpus = 1;
    expect(() => parseComputeCatalog(malformed)).toThrow(/gpu/i);
    delete offer.hardware;
    expect(parseComputeCatalog(catalog).offers[0]?.hardware).toBeUndefined();
    const price = { ...offer.specSource, kind: "aws_ec2_prices" as const };
    offer.specSource = price; catalog.sources = [price]; offer.hardware = { physicalCores: 24 };
    expect(() => parseComputeCatalog(catalog)).toThrow(/native instance type/i);
  });
});
