/**
 * The smallest hardware a manifest needs, as a `/compute-recommendations`
 * request body. Pure and client-safe.
 *
 * The VM comparison prices ONE machine type. Zenith sizes it to hold every
 * managed service of the working manifest at its declared size and replica
 * count (`SIZE_SPECS`: nano 0.25 vCPU/256 MiB … performance 2 vCPU/4 GiB),
 * rounded up to a whole vCPU and at least 1 GiB. The request is therefore
 * never empty, which the endpoint refuses with 400.
 */
import { SIZE_SPECS, type PlacementSize } from "@/lib/placement/sizes";

export interface WorkloadService {
  name: string;
  size: string;
  replicas: number;
}

export interface ComputeMinimum {
  minimumVcpus: number;
  minimumMemoryMiB: number;
  /** plain-language basis, shown next to the request */
  basis: string;
}

const FLOOR_MEMORY_MIB = 1024;

export function computeMinimumFor(services: readonly WorkloadService[]): ComputeMinimum {
  let vcpus = 0;
  let memory = 0;
  const parts: string[] = [];
  for (const s of services) {
    const spec = SIZE_SPECS[s.size as PlacementSize] ?? SIZE_SPECS.small;
    const replicas = Math.max(1, Math.floor(s.replicas || 0));
    vcpus += spec.vcpu * replicas;
    memory += spec.memoryMb * replicas;
    parts.push(`${s.name} ${s.size} × ${replicas}`);
  }
  const minimumVcpus = Math.max(1, Math.ceil(vcpus - 1e-9));
  const minimumMemoryMiB = Math.max(FLOOR_MEMORY_MIB, Math.ceil(memory));
  const basis = services.length
    ? `One VM that holds every service: ${parts.join(", ")} = ${trim(vcpus)} vCPU and ${trim(memory)} MiB, rounded up to ${minimumVcpus} vCPU and ${minimumMemoryMiB} MiB.`
    : `The manifest has no services yet, so the smallest useful VM is compared: ${minimumVcpus} vCPU and ${minimumMemoryMiB} MiB.`;
  return { minimumVcpus, minimumMemoryMiB, basis };
}

const trim = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, ""));

/** The request body: hardware minimums only; cost-only scoring, 10 results. */
export function computeRequestBody(min: ComputeMinimum): { minimumVcpus: number; minimumMemoryMiB: number; limit: number } {
  return { minimumVcpus: min.minimumVcpus, minimumMemoryMiB: min.minimumMemoryMiB, limit: 10 };
}
