/**
 * Derive single-VM compute requirements from the project's working manifest
 * (which the AI repo analysis proposes and the user edits) when a
 * /compute-recommendations request names no hardware.
 *
 * Model: every managed, non-static service runs on the VM with its declared
 * size × replicas (the same nano/small/standard/performance table the
 * placement solver and cost model use). A scaled-to-zero service (replicas 0)
 * still needs room for one replica. Managed data resources (Postgres, Redis,
 * object storage, ...) are NOT folded in: they are separate managed services.
 * The OS and container runtime get a fixed reserve. The result is a floor
 * for discovery, not a capacity plan.
 */
import { SIZE_SPECS, isPlacementSize } from "@/lib/placement/sizes";

export const OS_RESERVE_MIB = 512;
export const DEFAULT_REQUIREMENTS = { minimumVcpus: 1, minimumMemoryMiB: 1024 } as const;

export interface DerivedRequirements {
  /** null when the request supplied its own requirements without this minimum. */
  minimumVcpus: number | null;
  minimumMemoryMiB: number | null;
  source: "request" | "manifest" | "default";
  /** Human-readable derivation, one line per contributing service. */
  basis: string[];
}

interface ServiceLike { name?: unknown; kind?: unknown; size?: unknown; replicas?: unknown; ownership?: unknown }

export function deriveRequirementsFromManifest(manifest: { services?: readonly ServiceLike[] } | undefined): DerivedRequirements {
  let vcpus = 0;
  let memoryMb = 0;
  const basis: string[] = [];
  for (const service of manifest?.services ?? []) {
    if (service.kind === "static" || (service.ownership !== undefined && service.ownership !== "managed")) continue;
    const size = isPlacementSize(service.size) ? service.size : "small";
    const replicas = typeof service.replicas === "number" && Number.isInteger(service.replicas) && service.replicas > 0 ? service.replicas : 1;
    const spec = SIZE_SPECS[size];
    vcpus += spec.vcpu * replicas;
    memoryMb += spec.memoryMb * replicas;
    basis.push(`${typeof service.name === "string" ? service.name : "service"}: ${replicas} × ${size} (${spec.vcpu} vCPU, ${spec.memoryMb} MiB)`);
  }
  if (basis.length === 0) {
    return { ...DEFAULT_REQUIREMENTS, source: "default", basis: ["No managed runtime services in the working manifest; using the 1 vCPU / 1 GiB default."] };
  }
  const minimumVcpus = Math.max(1, Math.ceil(vcpus - 1e-9));
  const minimumMemoryMiB = Math.max(DEFAULT_REQUIREMENTS.minimumMemoryMiB, Math.ceil((memoryMb + OS_RESERVE_MIB) / 512) * 512);
  basis.push(`+ ${OS_RESERVE_MIB} MiB OS reserve, rounded up to 512 MiB: ${minimumVcpus} vCPU, ${minimumMemoryMiB} MiB.`);
  return { minimumVcpus, minimumMemoryMiB, source: "manifest", basis };
}
