import { q, revisionManifestAsync } from "@/lib/db/store";
import { defaultManagedSubstrate } from "@/lib/platform/zenith-managed";
import { dig } from "@/lib/providers/zenith/k8s-port";
import { assertSessionMatches } from "@/lib/providers/zenith/session";
import { platformTlsMetadata } from "@/lib/providers/zenith/tls";
import { createTlsObjectClient } from "@/lib/providers/zenith/tls-client";
import { environmentServingStatus, type ServingObjectStatus } from "./readiness";

import { managedPrivateAddress, type ManagedPrivateAddress, type NetworkViewScope as Scope } from "./network-view";

/** Call only after requireManagedEnvironment has authorized the same scope. */
export async function deployedPrivateAddress(scope: Scope, serviceId?: string): Promise<ManagedPrivateAddress | null> {
  if (!serviceId) return null;
  const env = q.environment(scope.environmentId);
  const project = env ? q.project(env.projectId) : undefined;
  const revision = env?.deployedRevisionId ? q.revision(env.deployedRevisionId) : undefined;
  if (!env || !project || project.id !== env.projectId || project.workspaceId !== scope.workspaceId || !revision || revision.projectId !== project.id) return null;
  const manifest = await revisionManifestAsync(revision.id);
  return managedPrivateAddress(manifest?.services.find(service => service.id === serviceId));
}

/** This is a strictly read-only Gateway/Certificate access path. In particular
 * never list controller resources, read Secret objects, or trust a hostname
 * from the request. Object identity must match its tenant and role. */
export async function readManagedTlsStatus(scope: Scope): Promise<ServingObjectStatus[]> {
  const port = defaultManagedSubstrate();
  try {
    if (!port.onboarding || port.substrate().gateway.mode !== "gateway_api") return [];
    const signal = AbortSignal.timeout(3500);
    return await port.onboarding.withPlanningSession({ ...scope, signal }, async session => {
      assertSessionMatches(session, scope);
      if (!session.gatewayKubernetes) return [];
      const hosts = session.customDomains ?? [];
      const client = createTlsObjectClient(session.gatewayKubernetes, session.substrate.gateway.namespace, { signal, requestTimeoutMs: 1700 });
      return environmentServingStatus({
        ...client,
        async read(ref) {
          if (ref.kind !== "Certificate" && ref.kind !== "Gateway") throw new Error("not a serving status object");
          const host = ref.kind === "Certificate" ? hosts.find(candidate =>
            platformTlsMetadata(session.tenant, session.substrate, "Certificate", candidate).name === ref.name) : undefined;
          const expected = platformTlsMetadata(session.tenant, session.substrate, ref.kind, host);
          if (ref.name !== expected.name || ref.namespace !== expected.namespace) throw new Error("not a scoped serving status object");
          const live = await client.read(ref);
          if (live && (dig(live, "metadata", "name") !== expected.name ||
            dig(live, "metadata", "namespace") !== expected.namespace ||
            Object.entries(expected.labels).some(([key,v]) => dig(live, "metadata", "labels", key) !== v) ||
            Object.entries(expected.annotations).some(([key,v]) => dig(live, "metadata", "annotations", key) !== v)))
            throw new Error("serving object ownership mismatch");
          return live;
        },
        apply: async () => { throw new Error("read only"); },
        delete: async () => { throw new Error("read only"); },
      }, session.tenant, session.substrate, hosts);
    });
  } catch {
    // An unavailable operator port is unknown, not an issued certificate.
    return [];
  }
}
