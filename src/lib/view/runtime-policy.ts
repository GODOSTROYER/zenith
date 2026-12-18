import type { Binding, CloudConnection, Environment, Route, Service } from "@/lib/domain/types";

/**
 * Browser rehearsal admission, not a provider permission check. Only the
 * built-in Sandbox connection is eligible; it has no real cloud behind it.
 * There is intentionally no host, credentials, adapter callback or feature
 * flag that could turn this rehearsal into a provider request.
 */
export function sandboxRehearsalBlock(
  projectId: string,
  environment: Pick<Environment, "projectId" | "class" | "connectionId" | "target"> | undefined,
  connection: Pick<CloudConnection, "id" | "provider"> | undefined,
  placements: readonly (string | undefined)[] = [],
): string | undefined {
  if (!environment || environment.projectId !== projectId) return "Choose a Sandbox environment in this project.";
  if (environment.class === "production") return "Production is excluded, even if it uses simulated hosting.";
  if (environment.class !== "sandbox" && environment.class !== "staging") return "This environment has no recognized Sandbox or staging class.";
  if (!connection || connection.id !== environment.connectionId || connection.provider !== "sandbox" ||
    (environment.target && environment.target.provider !== "sandbox") || placements.some(provider => provider && provider !== "sandbox"))
    return "Rehearsals only run on the built-in Zenith Sandbox. Live runtime operations are unavailable.";
  return undefined;
}

/** These are working-draft facts only, never claims about live routing or capacity. */
export function serviceRuntimeFacts(
  service: Pick<Service, "id" | "kind" | "ownership" | "replicas">,
  manifest: { routes: readonly Pick<Route, "id">[]; bindings: readonly Pick<Binding, "from" | "to" | "capability">[] },
) {
  const routeIds = new Set(manifest.routes.map(route => route.id));
  const routeConfigured = manifest.bindings.some(edge =>
    edge.to === service.id && edge.capability === "http" && routeIds.has(edge.from));
  const editable = service.ownership === "managed" && (service.kind === "web" || service.kind === "worker");
  return {
    routeConfigured,
    configuredReplicas: editable ? service.replicas : null,
    capacityLabel: editable ? "Fixed instances in the draft" : "Not managed here",
    autoscalingDetail: editable
      ? "Autoscaling is unavailable until a provider pilot is verified. No autoscaling settings are saved."
      : "Zenith does not manage instance scaling for this workload here.",
    visibilityLabel: routeConfigured ? "HTTP route configured" : "No HTTP route configured",
    visibilityDetail: "This is draft routing, not a test of network exposure. Private visibility cannot be set here.",
  };
}
