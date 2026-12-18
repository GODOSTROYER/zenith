import type { Deployment, DeploymentStep, Environment } from "@/lib/domain/types";
import type { ManifestGraph } from "./manifest-shape";

/** An environment's *current* cloud and draft cost do not establish what an old run provisioned. */
export function isDeploymentRehearsal(
  deployment: Pick<Deployment, "executor" | "outputs">,
  currentProvider?: string
): boolean {
  if (deployment.executor === "workflow") return false;
  // LocalStack can record non-simulated local resource outputs alongside simulated service previews.
  if (currentProvider === "localstack") return true;
  if (deployment.outputs.some((output) => output.simulated === false)) return false;
  return currentProvider === "sandbox" || deployment.outputs.some((output) => output.simulated === true);
}

/** A workflow step can finish with zero probes, or cover internal resources only. */
export function recordedVerification(steps: readonly DeploymentStep[]): string {
  const verify = steps.filter((s) => s.phase === "verify");
  if (!verify.length) return "No verification steps were recorded.";
  const completed = verify.filter((s) => s.status === "done").length;
  if (verify.every((s) => s.status === "skipped")) return "All verification steps were skipped.";
  if (completed !== verify.length) return `${completed} of ${verify.length} verification steps completed.`;
  return completed === 1 ? "One verification step completed." : `${completed} verification steps completed.`;
}

/** Inspect only the deployment's immutable revision, not the working draft. */
type RouteState = "none" | "no_https" | "unbound" | "configured";

export function recordedPublicRoute(manifest?: ManifestGraph | null): RouteState | undefined {
  if (!manifest) return undefined;
  if (manifest.routes.length === 0) return "none";
  const tls = new Set(manifest.routes.filter((route) => route.tls).map((route) => route.id));
  if (!tls.size) return "no_https";
  const services = new Set(manifest.services.map((svc) => svc.id));
  return manifest.bindings.some((b) => b.capability === "http" && tls.has(b.from) && services.has(b.to))
    ? "configured" : "unbound";
}

export interface DeploymentResult {
  title: string;
  status: string;
  summary: string;
  website: { state: "not_published" | "not_current" | "no_route" | "no_https" | "unbound" | "unverified"; note: string };
}

/**
 * Terminal success is an execution result, not a public-site receipt. A verified, non-simulated
 * HTTPS response identifying this workspace, environment, deployment, revision and route is
 * not part of the product snapshot. Deliberately return no URL, even when an output, a
 * recorded verification step, or the environment's current revision looks plausible.
 */
export function completedDeploymentResult(
  deployment: Pick<Deployment, "revisionId" | "environmentId" | "steps">,
  context: {
    rehearsal: boolean;
    revisionNumber?: number;
    environment?: Pick<Environment, "id" | "deployedRevisionId">;
    /** From this exact immutable revision, never the working draft. */
    route?: RouteState;
  }
): DeploymentResult {
  const rev = context.revisionNumber === undefined ? "" : ` for revision ${context.revisionNumber}`;
  const active = context.environment?.id === deployment.environmentId ? context.environment.deployedRevisionId : undefined;
  const history = active && active !== deployment.revisionId;
  let website: DeploymentResult["website"];
  if (context.rehearsal) {
    website = { state: "not_published", note: "A rehearsal does not publish a website or run your application in AWS." };
  } else if (history) {
    website = { state: "not_current", note: "The environment now points to a different revision. There is no current website link for this run." };
  } else if (context.route === "none") {
    website = { state: "no_route", note: "This revision has no public route. To publish a website, add an HTTPS route and bind it to the web service before deploying again." };
  } else if (context.route === "no_https") {
    website = { state: "no_https", note: "No route in this revision has HTTPS enabled. Enable TLS on the website route before deploying again." };
  } else if (context.route === "unbound") {
    website = { state: "unbound", note: "This revision has no HTTPS route connected to a service. Add an HTTP binding from the route to the web service before deploying again." };
  } else {
    website = { state: "unverified", note: "Public website not verified. Before sharing a link, confirm that the HTTPS endpoint serves this revision." };
  }
  return {
    title: `${context.rehearsal ? "Rehearsal" : "Deployment run"} completed${rev}`,
    status: context.rehearsal ? "Rehearsed" : "Completed",
    summary: recordedVerification(deployment.steps),
    website,
  };
}
