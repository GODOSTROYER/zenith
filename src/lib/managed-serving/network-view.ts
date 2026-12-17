import { objectName } from "@/lib/providers/kubernetes/naming";
import type { Service } from "@/lib/domain/types";
import type { ServingObjectStatus } from "./readiness";

export type NetworkViewScope = { workspaceId: string; environmentId: string };
type Certificate = ServingObjectStatus["state"];
export interface EnvironmentNetworkStatus {
  environmentId: string;
  wildcardCertificate: Certificate;
  gateway: Certificate;
  certificates: { hostname: string; state: Certificate }[];
  privateAddress: ManagedPrivateAddress | null;
  probeConfigured: boolean;
}
export interface ManagedPrivateAddress { serviceId: string; host: string; port: number; source: "deployed_config" }

/** Same-namespace name and port emitted by Kubernetes for a managed Zenith
 * workload. Derived from the deployed configuration, not a live reachability
 * claim. Unmanaged services, jobs and unknown providers make no such promise. */
export function managedPrivateAddress(service: Service | undefined): ManagedPrivateAddress | null {
  if (!service || service.ownership !== "managed" || service.kind === "cron") return null;
  const port = service.kind === "static" ? 8080 : service.port;
  if (!port || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { serviceId: service.id, host: objectName({ address: "service/" + service.name }), port, source: "deployed_config" };
}

export function networkStatus(scope: NetworkViewScope, objects: readonly ServingObjectStatus[], privateAddress: ManagedPrivateAddress | null, probeConfigured: boolean): EnvironmentNetworkStatus {
  return {
    environmentId: scope.environmentId,
    wildcardCertificate: objects.find(item => item.object === "wildcard_certificate")?.state ?? "unknown",
    gateway: objects.find(item => item.object === "gateway")?.state ?? "unknown",
    certificates: objects.flatMap(item => item.object === "custom_certificate" && item.host ? [{ hostname: item.host, state: item.state }] : []),
    privateAddress,
    probeConfigured,
  };
}
