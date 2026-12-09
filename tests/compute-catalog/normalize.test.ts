import { describe, expect, it } from "vitest";
import { recommendCompute, type ComputeLatencyObservation } from "../../src/lib/compute-catalog/recommend";
import { normalizeComputeSnapshots } from "../../src/lib/compute-catalog/normalize";
import type { ComputeSnapshotKind, RawComputeSnapshot } from "../../src/lib/compute-catalog/types";

// Synthetic native response shapes exercise pricing semantics; these are not live-price fixtures.
const RETRIEVED = "2026-11-25T12:00:00.000Z";
const EFFECTIVE = "2026-11-01T00:00:00.000Z";
const OPTIONS = { version: "fixture-native-v1", generatedAt: "2026-11-26T00:00:00.000Z" };

function snapshot(kind: ComputeSnapshotKind, data: unknown, region?: string, url?: string): RawComputeSnapshot {
  const urls: Partial<Record<ComputeSnapshotKind, string>> = {
    aws_ec2_prices: "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/20261101/us-west-2/index.json",
    aws_instance_types: "https://ec2.us-west-2.amazonaws.com/?Action=DescribeInstanceTypes",
    aws_instance_offerings: "https://ec2.us-west-2.amazonaws.com/?Action=DescribeInstanceTypeOfferings",
    gcp_machine_types: "https://compute.googleapis.com/compute/v1/projects/fixture/aggregated/machineTypes",
    gcp_skus: "https://cloudbilling.googleapis.com/v1/services/6F81-5844-456A/skus",
    azure_resource_skus: "https://management.azure.com/subscriptions/fixture/providers/Microsoft.Compute/skus?api-version=2021-07-01",
    azure_retail_prices: "https://prices.azure.com/api/retail/prices?currencyCode=USD",
  };
  return { kind, url: url ?? urls[kind]!, retrievedAt: RETRIEVED, ...(region ? { region } : {}), data };
}

function awsProduct(sku: string, overrides: Record<string, unknown> = {}) {
  return {
    sku, productFamily: "Compute Instance",
    attributes: { instanceType: "m8g.xlarge", regionCode: "us-west-2", vcpu: "4", memory: "16 GiB", operatingSystem: "Linux", tenancy: "Shared", preInstalledSw: "NA", capacitystatus: "Used", physicalProcessor: "AWS Graviton4", operation: "RunInstances", ...overrides },
  };
}

function awsTerm(amount: string, effectiveDate = EFFECTIVE, unit = "Hrs") {
  return { effectiveDate, priceDimensions: { hourly: { unit, beginRange: "0", endRange: "Inf", pricePerUnit: { USD: amount } } } };
}

function awsPrices(entries = [{ product: awsProduct("AWS-A"), term: awsTerm("0.123456789123") }]) {
  return snapshot("aws_ec2_prices", {
    products: Object.fromEntries(entries.map(({ product }) => [product.sku, product])),
    terms: { OnDemand: Object.fromEntries(entries.map(({ product, term }) => [product.sku, { current: term }])) },
  }, "us-west-2");
}

function awsTypes(types = [{ InstanceType: "m8g.xlarge", VCpuInfo: { DefaultVCpus: 4 }, MemoryInfo: { SizeInMiB: 16384 }, ProcessorInfo: { SupportedArchitectures: ["arm64"] }, BurstablePerformanceSupported: false }]) {
  return snapshot("aws_instance_types", { InstanceTypes: types }, "us-west-2");
}

function gcpMachine(name = "e2-standard-4", overrides: Record<string, unknown> = {}) {
  return { name, guestCpus: 4, memoryMb: 16384, architecture: "X86_64", isSharedCpu: false, ...overrides };
}

function gcpMachines(machines = [gcpMachine()], zone = "us-central1-a") {
  return snapshot("gcp_machine_types", { items: { [`zones/${zone}`]: { machineTypes: machines } } });
}

function gcpPriceInfo(nanos: number, unit = "h", effectiveTime = EFFECTIVE) {
  return { effectiveTime, pricingExpression: { usageUnit: unit, tieredRates: [{ startUsageAmount: 0, unitPrice: { currencyCode: "USD", units: "0", nanos } }] } };
}

function gcpSku(skuId: string, component: "Core" | "Ram", nanos: number, overrides: Record<string, unknown> = {}) {
  return {
    skuId, description: `E2 Instance ${component} running in Americas`,
    category: { serviceDisplayName: "Compute Engine", resourceFamily: "Compute", usageType: "OnDemand" },
    serviceRegions: ["us-central1"], pricingInfo: [gcpPriceInfo(nanos, component === "Core" ? "h" : "GiBy.h")], ...overrides,
  };
}

function gcpPrices(skus = [gcpSku("CPU-A", "Core", 20_000_000), gcpSku("RAM-A", "Ram", 3_000_000)]) {
  return snapshot("gcp_skus", { skus });
}

function azureSku(overrides: Record<string, unknown> = {}) {
  return {
    resourceType: "virtualMachines", name: "Standard_D4s_v5", family: "standardDSv5Family", locations: ["eastus"],
    capabilities: [{ name: "vCPUs", value: "4" }, { name: "MemoryGB", value: "16" }, { name: "CpuArchitectureType", value: "x64" }],
    restrictions: [], ...overrides,
  };
}

function azureMeter(overrides: Record<string, unknown> = {}) {
  return {
    serviceName: "Virtual Machines", type: "Consumption", isPrimaryMeterRegion: true, currencyCode: "USD",
    productName: "Virtual Machines Dsv5 Series", skuName: "D4s v5", meterName: "D4s v5", meterId: "AZURE-A",
    armRegionName: "eastus", armSkuName: "Standard_D4s_v5", unitOfMeasure: "1 Hour", tierMinimumUnits: 0,
    retailPrice: 0.192, effectiveStartDate: EFFECTIVE, ...overrides,
  };
}

describe("native compute snapshot normalization", () => {
  it("uses native Azure capabilities for the matching zone and retains base capacities elsewhere", () => {
    const sku = azureSku({ locationInfo: [{ location: "eastus", zones: ["1", "2"], zoneDetails: [
      { Name: ["2"], capabilities: [{ name: "vCPUsAvailable", value: "2" }, { name: "MemoryGB", value: "8" }] },
    ] }] });
    const catalog = normalizeComputeSnapshots([snapshot("azure_resource_skus", { value: [sku] })], OPTIONS);
    expect(catalog.offers.map(offer => [offer.zone, offer.vcpus, offer.memoryMiB])).toEqual([["1", 4, 16384], ["2", 2, 8192]]);
  });

  it("preserves native AWS names and exact decimal prices without asserting offering inventory", () => {
    const catalog = normalizeComputeSnapshots([awsPrices()], OPTIONS);
    expect(catalog.offers).toHaveLength(1);
    expect(catalog.offers[0]).toMatchObject({ instanceType: "m8g.xlarge", vcpus: 4, memoryMiB: 16384, architecture: "arm64", cpuMode: "unknown", offeringState: "catalog_only", price: { hourlyUsd: "0.123456789123" } });
    expect(catalog.coverage[0]).toMatchObject({ provider: "aws", regions: ["us-west-2"], offerCount: 1, pricedOfferCount: 1, scope: "imported_snapshots" });
    expect(catalog.sources[0]!.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("joins AWS authoritative capabilities and zonal offerings while retaining unpriced hardware", () => {
    const catalog = normalizeComputeSnapshots([
      awsPrices(), awsTypes([
        { InstanceType: "m8g.xlarge", VCpuInfo: { DefaultVCpus: 4 }, MemoryInfo: { SizeInMiB: 16384 }, ProcessorInfo: { SupportedArchitectures: ["arm64"] }, BurstablePerformanceSupported: false },
        { InstanceType: "t4g.xlarge", VCpuInfo: { DefaultVCpus: 4 }, MemoryInfo: { SizeInMiB: 16384 }, ProcessorInfo: { SupportedArchitectures: ["arm64"] }, BurstablePerformanceSupported: true },
      ]),
      snapshot("aws_instance_offerings", { InstanceTypeOfferings: [
        { InstanceType: "m8g.xlarge", LocationType: "availability-zone-id", Location: "usw2-az1" },
        { InstanceType: "t4g.xlarge", LocationType: "region", Location: "us-west-2" },
      ] }, "us-west-2"),
    ], OPTIONS);
    expect(catalog.offers.find(o => o.instanceType === "m8g.xlarge")).toMatchObject({ zone: "usw2-az1", cpuMode: "sustained", offeringState: "offered" });
    expect(catalog.offers.find(o => o.instanceType === "t4g.xlarge")).toMatchObject({ cpuMode: "burstable", price: null, offeringState: "offered" });
    expect(catalog.coverage[0]!.pricedOfferCount).toBe(1);
  });

  it("rejects alternate AWS licenses, tenancy, and future prices instead of picking the cheapest row", () => {
    const catalog = normalizeComputeSnapshots([awsPrices([
      { product: awsProduct("BASE"), term: awsTerm("0.2") },
      { product: awsProduct("WINDOWS", { operatingSystem: "Windows" }), term: awsTerm("0.01") },
      { product: awsProduct("DEDICATED", { tenancy: "Dedicated" }), term: awsTerm("0.02") },
      { product: awsProduct("SQL", { preInstalledSw: "SQL Std" }), term: awsTerm("0.03") },
      { product: awsProduct("LICENSE", { operation: "RunInstances:0g00" }), term: awsTerm("0.001") },
      { product: awsProduct("FUTURE"), term: awsTerm("0.001", "2026-12-01T00:00:00.000Z") },
    ])], OPTIONS);
    expect(catalog.offers[0]!.price?.hourlyUsd).toBe("0.2");
  });

  it("leaves conflicting AWS price meters unpriced", () => {
    const catalog = normalizeComputeSnapshots([awsPrices([
      { product: awsProduct("A"), term: awsTerm("0.2") },
      { product: awsProduct("B"), term: awsTerm("0.1") },
    ])], OPTIONS);
    expect(catalog.offers[0]!.price).toBeNull();
    expect(catalog.offers[0]!.warnings.join(" ")).toContain("Conflicting eligible price meters");
  });

  it("compares evidence freshness as instants even when source timestamps have different offsets", () => {
    const older = awsPrices();
    older.retrievedAt = "2026-11-25T12:00:00+02:00";
    const newer = awsPrices();
    newer.retrievedAt = "2026-11-25T11:00:00Z";
    newer.url = newer.url.replace("20261101", "20261102");
    const catalog = normalizeComputeSnapshots([older, newer], OPTIONS);
    expect(catalog.offers[0]!.price?.source.retrievedAt).toBe(newer.retrievedAt);
  });

  it("does not replace a current unsupported AWS tier with an older flat price", () => {
    const catalog = normalizeComputeSnapshots([snapshot("aws_ec2_prices", {
      products: { A: awsProduct("A", { memory: "1,024 GiB" }) },
      terms: { OnDemand: { A: { old: awsTerm("0.1", "2026-10-01T00:00:00.000Z"), current: awsTerm("0.2", EFFECTIVE, "Requests") } } },
    }, "us-west-2")], OPTIONS);
    expect(catalog.offers[0]!.memoryMiB).toBe(1_048_576);
    expect(catalog.offers[0]!.price).toBeNull();
  });

  it("composes GCP CPU and RAM rates using native CPU/memory quantities and exact arithmetic", () => {
    const catalog = normalizeComputeSnapshots([gcpMachines(), gcpPrices()], OPTIONS);
    expect(catalog.offers[0]).toMatchObject({ instanceType: "e2-standard-4", region: "us-central1", zone: "us-central1-a", vcpus: 4, memoryMiB: 16384, offeringState: "offered", cpuMode: "sustained", price: { hourlyUsd: "0.128", nativeSku: "CPU-A+RAM-A" } });
  });

  it("retains unsupported, shared-core, and custom GCP shapes without applying standard CPU rates", () => {
    const catalog = normalizeComputeSnapshots([gcpMachines([
      gcpMachine("e2-standard-4"), gcpMachine("e2-medium", { guestCpus: 2, memoryMb: 4096, isSharedCpu: true }),
      gcpMachine("e2-custom-4-16384"), gcpMachine("a3-highgpu-8g", { guestCpus: 208, memoryMb: 1_916_928 }),
    ]), gcpPrices()], OPTIONS);
    expect(catalog.offers).toHaveLength(4);
    expect(catalog.offers.filter(o => o.price !== null)).toHaveLength(1);
    expect(catalog.offers.find(o => o.instanceType === "e2-medium")!.cpuMode).toBe("shared");
    expect(catalog.coverage[0]!.warnings.join(" ")).toContain("2 native GCP offers");
  });

  it.each([
    ["c2", "Compute optimized"], ["c2d", "C2D AMD Instance"], ["c3", "C3 Instance"], ["c3d", "C3D Instance"],
    ["c4", "C4 Instance"], ["c4d", "C4D Instance"], ["c4a", "C4A Arm Instance"], ["n4", "N4 Instance"],
    ["n4a", "N4A Instance"], ["n4d", "N4D Instance"],
  ])("prices the native %s family against exact public SKU labels", (family, prefix) => {
    const skus = [
      gcpSku("CPU", "Core", 20_000_000, { description: `${prefix} Core running in Americas` }),
      gcpSku("RAM", "Ram", 3_000_000, { description: `${prefix} Ram running in Americas` }),
      gcpSku("SINGLE-TENANT", "Core", 1, { description: `${prefix} Sole Tenancy Core running in Americas` }),
    ];
    const catalog = normalizeComputeSnapshots([gcpMachines([
      gcpMachine(`${family}-standard-4`), gcpMachine(`${family}-standard-4-lssd`),
      gcpMachine(`${family}-highmem-4`, { accelerators: [{ guestAcceleratorType: "example-gpu", guestAcceleratorCount: 1 }] }),
    ]), gcpPrices(skus)], OPTIONS);
    expect(catalog.offers.filter(o => o.price).map(o => [o.instanceType, o.price!.hourlyUsd])).toEqual([[`${family}-standard-4`, "0.128"]]);
  });

  it.each([
    ["custom-4-32768-ext", "Custom", "Custom Extended Ram", 32768, "0.218"],
    ["n2d-custom-4-40960-ext", "N2D AMD Custom", "N2D AMD Custom Extended Ram", 40960, "0.256"],
    ["n4-custom-4-40960-ext", "N4 Custom", "N4 Custom Extended Instance Ram", 40960, "0.256"],
    ["e2-custom-4-16384", "E2 Custom", "", 16384, "0.128"],
  ] as const)("quotes %s with its native custom premium meters and separately billed excess memory", (type, prefix, extendedLabel, memoryMb, expected) => {
    const skus = [
      gcpSku("CUSTOM-CPU", "Core", 20_000_000, { description: `${prefix} Instance Core running in Americas` }),
      gcpSku("CUSTOM-RAM", "Ram", 3_000_000, { description: `${prefix} Instance Ram running in Americas` }),
    ];
    if (extendedLabel) {
      const incomplete = normalizeComputeSnapshots([gcpMachines([gcpMachine(type, { memoryMb })]), gcpPrices(skus)], OPTIONS);
      expect(incomplete.offers[0]!.price).toBeNull();
      skus.push(gcpSku("EXT-RAM", "Ram", 10_000_000, { description: `${extendedLabel} running in Americas` }));
    }
    const catalog = normalizeComputeSnapshots([gcpMachines([gcpMachine(type, { memoryMb })]), gcpPrices(skus)], OPTIONS);
    expect(catalog.offers[0]!.price).toMatchObject({ hourlyUsd: expected, nativeSku: extendedLabel ? "CUSTOM-CPU+CUSTOM-RAM+EXT-RAM" : "CUSTOM-CPU+CUSTOM-RAM" });
  });

  it.each([["f1-micro", "Micro Instance with burstable CPU"], ["g1-small", "Small Instance with 1 VCPU"]])("prices shared %s from the VM-hour bundle exactly once", (type, label) => {
    const catalog = normalizeComputeSnapshots([gcpMachines([gcpMachine(type, { guestCpus: 1, memoryMb: 614, isSharedCpu: true })]),
      gcpPrices([gcpSku("VM-HOUR", "Core", 8_000_000, { description: `${label} running in Americas` })])], OPTIONS);
    expect(catalog.offers[0]).toMatchObject({ cpuMode: "shared", price: { nativeSku: "VM-HOUR", hourlyUsd: "0.008" } });
  });

  it("chooses the latest effective GCP component version and excludes future/committed meters", () => {
    const cpu = gcpSku("CPU-A", "Core", 1, { pricingInfo: [
      gcpPriceInfo(10_000_000, "h", "2026-10-01T00:00:00.000Z"), gcpPriceInfo(20_000_000),
      gcpPriceInfo(1, "h", "2026-12-01T00:00:00.000Z"),
    ] });
    const committed = gcpSku("CPU-CUD", "Core", 1, { category: { serviceDisplayName: "Compute Engine", resourceFamily: "Compute", usageType: "Commit1Yr" } });
    const catalog = normalizeComputeSnapshots([gcpMachines(), gcpPrices([cpu, gcpSku("RAM-A", "Ram", 3_000_000), committed])], OPTIONS);
    expect(catalog.offers[0]!.price?.hourlyUsd).toBe("0.128");
    expect(catalog.offers[0]!.price?.effectiveAt).toBe(EFFECTIVE);
  });

  it("never treats absent GCP RAM or ambiguous CPU components as zero", () => {
    for (const skus of [
      [gcpSku("CPU-A", "Core", 20_000_000)],
      [gcpSku("CPU-A", "Core", 20_000_000), gcpSku("CPU-B", "Core", 10_000_000), gcpSku("RAM-A", "Ram", 3_000_000)],
    ]) {
      const catalog = normalizeComputeSnapshots([gcpMachines(), gcpPrices(skus)], OPTIONS);
      expect(catalog.offers[0]!.price).toBeNull();
      expect(catalog.coverage[0]!.pricedOfferCount).toBe(0);
    }
  });

  it("does not fall back to historical GCP components when the current unit is unsupported", () => {
    const cpu = gcpSku("CPU-A", "Core", 1, { pricingInfo: [
      gcpPriceInfo(10_000_000, "h", "2026-10-01T00:00:00.000Z"), gcpPriceInfo(20_000_000, "s"),
    ] });
    const catalog = normalizeComputeSnapshots([gcpMachines(), gcpPrices([cpu, gcpSku("RAM-A", "Ram", 3_000_000)])], OPTIONS);
    expect(catalog.offers[0]!.price).toBeNull();
    expect(catalog.offers[0]!.warnings.join(" ")).toContain("no historical price was substituted");
  });

  it("uses the older retrieval time when GCP components came from separate snapshots", () => {
    const ram = gcpPrices([gcpSku("RAM-A", "Ram", 3_000_000)]);
    ram.url += "?pageToken=ram";
    ram.retrievedAt = "2026-11-20T00:00:00.000Z";
    const cpu = gcpPrices([gcpSku("CPU-A", "Core", 20_000_000)]);
    cpu.data = { ...(cpu.data as Record<string, unknown>), nextPageToken: "ram" };
    const catalog = normalizeComputeSnapshots([gcpMachines(), cpu, ram], OPTIONS);
    expect(catalog.offers[0]!.price?.source.retrievedAt).toBe(ram.retrievedAt);
    expect(catalog.sources).toHaveLength(3);
  });

  it("does not infer GCP architecture from a family name", () => {
    const catalog = normalizeComputeSnapshots([gcpMachines([gcpMachine("t2a-standard-4", { architecture: undefined })])], OPTIONS);
    expect(catalog.offers[0]!.architecture).toBe("unknown");
  });

  it("does not advertise obsolete GCP machine types as deployable offerings", () => {
    const catalog = normalizeComputeSnapshots([gcpMachines([
      gcpMachine("e2-standard-4", { deprecated: { state: "OBSOLETE" } }),
      gcpMachine("n2-standard-4", { deprecated: { state: "DEPRECATED" } }),
    ])], OPTIONS);
    expect(catalog.offers.find(o => o.instanceType === "e2-standard-4")!.offeringState).toBe("catalog_only");
    expect(catalog.offers.find(o => o.instanceType === "n2-standard-4")!.offeringState).toBe("offered");
    expect(catalog.offers[0]!.warnings.join(" ")).toContain("OBSOLETE");
  });

  it("joins Azure capabilities and excludes Windows, Spot, reservations, and nonprimary meters", () => {
    const catalog = normalizeComputeSnapshots([
      snapshot("azure_resource_skus", { value: [azureSku()] }),
      snapshot("azure_retail_prices", { Items: [
        azureMeter(), azureMeter({ meterId: "WINDOWS", productName: "Virtual Machines Dsv5 Series Windows", retailPrice: 0.01 }),
        azureMeter({ meterId: "SPOT", skuName: "D4s v5 Spot", retailPrice: 0.001 }),
        azureMeter({ meterId: "RESERVED", type: "Reservation", retailPrice: 0.02 }),
        azureMeter({ meterId: "SECONDARY", isPrimaryMeterRegion: false, retailPrice: 0.01 }),
      ] }),
    ], OPTIONS);
    expect(catalog.offers[0]).toMatchObject({ instanceType: "Standard_D4s_v5", vcpus: 4, memoryMiB: 16384, architecture: "x86_64", cpuMode: "sustained", offeringState: "offered", price: { hourlyUsd: "0.192" } });
  });

  it("retains constrained CPUs, native ARM architecture, and location-specific Azure restrictions", () => {
    const catalog = normalizeComputeSnapshots([
      snapshot("azure_resource_skus", { value: [azureSku({
        capabilities: [{ name: "vCPUs", value: "8" }, { name: "vCPUsAvailable", value: "4" }, { name: "MemoryGB", value: "16" }, { name: "CpuArchitectureType", value: "Arm64" }],
        locationInfo: [{ location: "eastus", zones: ["1", "2"] }],
        restrictions: [{ type: "Zone", restrictionInfo: { locations: ["eastus"], zones: ["1"] } }],
      })] }), snapshot("azure_retail_prices", { Items: [azureMeter()] }),
    ], OPTIONS);
    expect(catalog.offers).toHaveLength(2);
    expect(catalog.offers.find(o => o.zone === "1")).toMatchObject({ vcpus: 4, architecture: "arm64", offeringState: "catalog_only" });
    expect(catalog.offers.find(o => o.zone === "2")).toMatchObject({ offeringState: "offered", price: { hourlyUsd: "0.192" } });
  });

  it("leaves an Azure shape unpriced when current meters conflict or use an unsupported unit", () => {
    for (const meters of [
      [azureMeter(), azureMeter({ meterId: "B", retailPrice: 0.1 })],
      [azureMeter({ effectiveStartDate: "2026-10-01T00:00:00.000Z" }), azureMeter({ unitOfMeasure: "100 Hours" })],
    ]) {
      const catalog = normalizeComputeSnapshots([snapshot("azure_resource_skus", { value: [azureSku()] }), snapshot("azure_retail_prices", { Items: meters })], OPTIONS);
      expect(catalog.offers[0]!.price).toBeNull();
    }
  });

  it("does not guess Azure hardware from retail SKU names", () => {
    const catalog = normalizeComputeSnapshots([snapshot("azure_retail_prices", { Items: [azureMeter()] })], OPTIONS);
    expect(catalog.offers).toEqual([]);
    expect(catalog.coverage[0]).toMatchObject({ regions: ["eastus"], offerCount: 0, pricedOfferCount: 0 });
    expect(catalog.coverage[0]!.warnings.join(" ")).toContain("lacked ARM capability inventory");
  });

  it("allows complete native pagination and rejects missing first pages, tails, or cycles", () => {
    const first = snapshot("gcp_skus", { skus: [], nextPageToken: "two" });
    const second = snapshot("gcp_skus", { skus: [] }, undefined, first.url + "?pageToken=two");
    expect(normalizeComputeSnapshots([first, second], OPTIONS).sources).toHaveLength(2);
    expect(() => normalizeComputeSnapshots([first], OPTIONS)).toThrow(/Incomplete pagination/);
    expect(() => normalizeComputeSnapshots([second], OPTIONS)).toThrow(/after the first page/);
    second.data = { skus: [], nextPageToken: "two" };
    expect(() => normalizeComputeSnapshots([first, second], OPTIONS)).toThrow(/cycle/);
  });

  it("rejects partial-success GCP responses and malformed native envelopes", () => {
    expect(() => normalizeComputeSnapshots([snapshot("gcp_machine_types", { items: { "zones/us-central1-a": { warning: { code: "UNREACHABLE" } } } })], OPTIONS)).toThrow(/Incomplete GCP/);
    expect(() => normalizeComputeSnapshots([snapshot("azure_resource_skus", { wrong: [] })], OPTIONS)).toThrow(/value array/);
    expect(() => normalizeComputeSnapshots([snapshot("aws_ec2_prices", { error: { message: "Unauthorized" } })], OPTIONS)).toThrow(/API error/);
  });

  it("refuses inconsistent native hardware instead of choosing the first snapshot", () => {
    const inconsistent = awsPrices([{ product: awsProduct("A", { vcpu: "8" }), term: awsTerm("0.1") }]);
    expect(() => normalizeComputeSnapshots([awsTypes(), inconsistent], OPTIONS)).toThrow(/hardware records disagree/);
  });

  it("rejects credential-bearing source URLs and retrieval timestamps after generation", () => {
    const data = awsPrices();
    data.url += "?api_key=never-store-this";
    expect(() => normalizeComputeSnapshots([data], OPTIONS)).toThrow(/credentials/);
    const future = awsPrices();
    future.retrievedAt = "2026-12-01T00:00:00.000Z";
    expect(() => normalizeComputeSnapshots([future], OPTIONS)).toThrow(/retrieval/);
  });

  it("produces stable coverage, source provenance, and offer ordering across input order", () => {
    const snapshots = [awsPrices(), awsTypes(), gcpMachines(), gcpPrices(), snapshot("azure_resource_skus", { value: [azureSku()] }), snapshot("azure_retail_prices", { Items: [azureMeter()] })];
    const first = normalizeComputeSnapshots(snapshots, OPTIONS);
    const second = normalizeComputeSnapshots([...snapshots].reverse(), OPTIONS);
    expect(first).toEqual(second);
    expect(first.coverage.map(c => [c.provider, c.offerCount, c.pricedOfferCount])).toEqual([["aws", 1, 1], ["gcp", 1, 1], ["azure", 1, 1]]);
    for (const offer of first.offers) {
      expect(first.sources).toContainEqual(offer.specSource);
      if (offer.price) expect(first.sources).toContainEqual(offer.price.source);
    }
  });
});


it("compares normalized vendor prices, workload sizes and measured latency across all three clouds", () => {
  const azureSize = "Standard_E8s_v5";
  const snapshots = [
    awsTypes(), awsPrices(), snapshot("aws_instance_offerings", { InstanceTypeOfferings: [
      { LocationType: "region", Location: "us-west-2", InstanceType: "m8g.xlarge" },
    ] }, "us-west-2"),
    gcpMachines([gcpMachine("e2-standard-16", { guestCpus: 16, memoryMb: 65536 })]), gcpPrices(),
    snapshot("azure_resource_skus", { value: [azureSku({ name: azureSize, family: "standardESv5Family",
      capabilities: [{ name: "vCPUs", value: "8" }, { name: "MemoryGB", value: "64" }, { name: "CpuArchitectureType", value: "x64" }],
    })] }),
    snapshot("azure_retail_prices", { Items: [azureMeter({ armSkuName: azureSize, productName: "Virtual Machines Esv5 Series",
      meterName: "E8s v5", skuName: "E8s v5" })] }),
  ];
  const catalog = normalizeComputeSnapshots(snapshots, OPTIONS);
  const now = OPTIONS.generatedAt;
  const workload = { hardware: { vcpus: { min: 3 }, memoryMiB: { min: 12160 } }, hoursPerMonth: 100 };
  const larger = { ...workload, hardware: { vcpus: { min: 7 }, memoryMiB: { min: 51000, max: 68000 } } };
  const small = recommendCompute(catalog, workload, { now });
  expect(small.eligibleCount).toBe(3);
  expect(small.chosen).toMatchObject({ offer: { provider: "aws", architecture: "arm64" }, monthlyComputeUsd: "12.3456789123" });
  const costOnly = recommendCompute(catalog, larger, { now });
  expect(costOnly.eligibleCount).toBe(2);
  expect(costOnly.chosen).toMatchObject({ offer: { provider: "azure" }, monthlyComputeUsd: "19.2" });

  const interactive = { ...larger, costWeight: 0.1, latencyWeight: 0.9, audience: [{ id: "visitors", weight: 1 }] };
  const measured = { audienceId: "visitors", metric: "rtt_p95_ms" as const, sampleCount: 200, observedAt: now, source: "fixture-probe" };
  const observations: ComputeLatencyObservation[] = [{ ...measured, provider: "gcp", region: "us-central1", valueMs: 8 }];
  const sparse = recommendCompute(catalog, interactive, { now, latencyObservations: observations });
  expect(sparse.chosen).toMatchObject({ offer: { provider: "gcp" }, monthlyComputeUsd: "51.2", weightedLatencyP95Ms: 8 });
  const azureId = costOnly.chosen!.offer.id;
  expect(sparse.rejected.find(row => row.offerId === azureId)?.reasonCodes).toContain("latency_missing");
  observations.push({ ...measured, provider: "azure", region: "eastus", valueMs: 140 });
  const weighted = recommendCompute(catalog, interactive, { now, latencyObservations: observations });
  expect(weighted.eligibleCount).toBe(2);
  expect(weighted.chosen?.offer.provider).toBe("gcp");
});

describe("native platform list rates", () => {
  it("joins license-specific EC2 billing operations to a single native machine", () => {
    const os = [
      ["BASE", "Linux", "RunInstances", "0.2"],
      ["WIN", "Windows", "RunInstances:0002", "0.45"],
      ["RHEL", "RHEL", "RunInstances:0010", "0.3"],
      ["SUSE", "SUSE", "RunInstances:000g", "0.32"],
      ["PRO", "Linux", "RunInstances:0g00", "0.26"],
      ["SQL", "Windows", "RunInstances:0006", "0.01"],
      ["BYOL", "Windows", "RunInstances:0800", "0.02"],
    ] as const;
    const catalog = normalizeComputeSnapshots([awsPrices(os.map(([sku, operatingSystem, operation, price]) => ({
      product: awsProduct(sku, { operatingSystem, operation, physicalProcessor: "Intel Xeon", instanceType: "m6i.xlarge" }), term: awsTerm(price),
    })))], OPTIONS);
    expect(catalog.offers).toHaveLength(1);
    const [offer] = catalog.offers;
    expect(offer!.price?.hourlyUsd).toBe("0.2");
    expect(Object.fromEntries(offer!.platformRates!.map(r => [r.platform.operatingSystem, r.price.hourlyUsd]))).toEqual({
      rhel: "0.3", suse: "0.32", ubuntu_pro: "0.26", windows: "0.45",
    });
  });

  it("selects only the matching full Azure Windows VM meter and preserves the Linux price", () => {
    const win = { productName: "Virtual Machines Dsv5 Series Windows" };
    const items = [
      azureMeter(), azureMeter({ ...win, meterId: "WINDOWS", retailPrice: 0.38 }),
      azureMeter({ ...win, meterId: "SPOT", skuName: "D4s v5 Spot", retailPrice: 0.05 }),
      azureMeter({ productName: "Windows Server License", meterId: "LIC", retailPrice: 0.02 }),
      azureMeter({ ...win, meterId: "SQL", skuName: "SQL Server", retailPrice: 0.04 }),
    ];
    const catalog = normalizeComputeSnapshots([snapshot("azure_resource_skus", { value: [azureSku()] }), snapshot("azure_retail_prices", { Items: items })], OPTIONS);
    expect(catalog.offers[0]).toMatchObject({ price: { hourlyUsd: "0.192" }, platformRates: [{ platform: { operatingSystem: "windows", tenancy: "shared" }, price: { hourlyUsd: "0.38", nativeSku: "WINDOWS" } }] });
  });
});
