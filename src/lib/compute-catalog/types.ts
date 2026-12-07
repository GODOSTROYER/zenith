/**
 * Native compute offers, separate from the existing manifest size aliases.
 * A catalog is evidence of an offer, never a promise of account eligibility,
 * available capacity, or application performance. Money stays decimal text.
 */
export type ComputeProvider = "aws" | "gcp" | "azure";
export type ComputeArchitecture = "x86_64" | "arm64" | "unknown";
export type ComputeCpuMode = "sustained" | "burstable" | "shared" | "unknown";

export type ComputeSnapshotKind =
  | "aws_ec2_prices"
  | "aws_instance_types"
  | "aws_instance_offerings"
  | "gcp_machine_types"
  | "gcp_skus"
  | "azure_resource_skus"
  | "azure_retail_prices";

export interface SourceEvidence {
  kind: ComputeSnapshotKind;
  /** Public source location without credentials or an authenticated query. */
  url: string;
  /** Full ISO-8601 timestamp. Fetch time is distinct from the effective price. */
  retrievedAt: string;
  /** SHA-256 of the imported native data, when recorded by the importer. */
  sha256?: string;
}

/** Operator-provided, native API response. Pagination must be completed by the collector. */
export interface RawComputeSnapshot extends SourceEvidence {
  region?: string;
  data: unknown;
}

export type NativeHardwareValue = string | number | boolean;

/** Optional observations from the offer's native hardware source. Omission means unknown. */
export interface ComputeHardware {
  /** Default cores allocated to this instance, when independently reported by the provider. */
  physicalCores?: number;
  /** Included GPU devices visible to the VM. Device counts alone do not establish GPU equivalence. */
  gpus?: number;
  gpuDevices?: { model: string; count: number; memoryMiB?: number }[];
  /** Installed local instance storage in bytes. Network-attached disks are excluded. */
  localStorageBytes?: number;
  /** Confirmed subset of local media when the provider omitted another storage counter. */
  localStorageAtLeastBytes?: number;
  /** Aggregate reported baseline across all network cards in Gbit/s. */
  networkBaselineGbps?: number;
  maxNetworkInterfaces?: number;
  /** Maximum additional data disks with one boot disk. */
  maxDataDisks?: number;
  /** Provider-scoped primitive properties from its hardware inventory. */
  native?: Record<string, NativeHardwareValue>;
}

export interface ComputeOffer {
  /** Stable provider/location/type key. Distinct zones remain distinct offers. */
  id: string;
  provider: ComputeProvider;
  region: string;
  zone?: string;
  instanceType: string;
  vcpus: number;
  memoryMiB: number;
  hardware?: ComputeHardware;
  architecture: ComputeArchitecture;
  cpuMode: ComputeCpuMode;
  operatingSystem: "linux";
  tenancy: "shared";
  purchaseModel: "on_demand";
  price: {
    /** Public USD per VM-hour. No currency conversion or discounts implied. */
    hourlyUsd: string;
    source: SourceEvidence;
    nativeSku?: string;
    effectiveAt?: string;
  } | null;
  /** Additional provider list rates for this hardware, including the named image license. */
  platformRates?: Array<{ platform: import("./platform").VmPlatform; price: NonNullable<ComputeOffer["price"]> }>;
  specSource: SourceEvidence;
  /** Native AWS page proving this exact type and location were offered when observed. */
  offeringSource?: SourceEvidence;
  /** A pricing record alone does not establish a regional hardware offering. */
  offeringState: "offered" | "catalog_only";
  warnings: string[];
}

export interface ComputeCatalogCoverage {
  provider: ComputeProvider;
  /** Only regions represented in the supplied source data. */
  regions: string[];
  offerCount: number;
  pricedOfferCount: number;
  /** Counts describe imported scopes; they never establish global coverage. */
  scope: "imported_snapshots";
  warnings: string[];
}

export interface ComputeCatalog {
  schemaVersion: 1;
  version: string;
  generatedAt: string;
  sources: SourceEvidence[];
  coverage: ComputeCatalogCoverage[];
  offers: ComputeOffer[];
  warnings: string[];
}

export interface NormalizeComputeOptions {
  version: string;
  generatedAt: string;
}
