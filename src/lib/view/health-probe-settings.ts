import type { Service } from "@/lib/domain/types";

export interface ProbeSetting {
  label: string;
  transport: "HTTP" | "TCP";
  path?: string;
  port?: number;
  accepts?: string;
  intervalSec: number;
  timeoutSec?: number;
  failureThreshold: number;
  initialDelaySec?: number;
}
export interface HealthProbeSettings {
  label: string;
  description: string;
  checks: ProbeSetting[];
}

interface Input {
  service: Pick<Service, "kind" | "port" | "healthPath" | "ownership">;
  provider?: string;
  routed: boolean;
  /** AWS bridge and legacy export have different ALB defaults. */
  awsMode?: "bridge" | "export";
}
/** Defaults in Zenith's provider emitters; not live settings or HTTP results.
 * Only fields explicitly emitted for each provider/path are shown here. */
export function healthProbeSettings({ service: s, provider, routed, awsMode }: Input): HealthProbeSettings {
  const answer = (label: string, description: string, checks: ProbeSetting[] = []): HealthProbeSettings => ({ label, description, checks });
  if (s.ownership !== "managed" || s.kind === "cron") return answer("Not applicable", "Zenith does not configure an HTTP probe for this workload.");
  if (provider === "sandbox" || provider === "localstack") return answer("Simulated environment", "The dashboard health value is simulated. No provider HTTP response was measured here.");
  if (provider === "kubernetes" || provider === "zenith") {
    const port = s.kind === "static" ? 8080 : s.port;
    const path = s.kind === "static" ? "/" : s.healthPath;
    if (!port) return answer("Kubernetes", "No port is declared, so no HTTP or TCP probe is emitted.");
    if (!path) return answer("Kubernetes defaults", "Without a path, the rendered workload only has a TCP readiness probe.", [
      { label: "Readiness", transport: "TCP", port, intervalSec: 10, failureThreshold: 3 },
    ]);
    return answer("Kubernetes defaults", "The provider's rendered HTTP probe defaults. These values aren't a live measurement.", [
      { label: "Startup", transport: "HTTP", path, port, intervalSec: 5, failureThreshold: 30 },
      { label: "Readiness", transport: "HTTP", path, port, intervalSec: 10, timeoutSec: 3, failureThreshold: 3 },
      { label: "Liveness", transport: "HTTP", path, port, intervalSec: 20, timeoutSec: 3, failureThreshold: 3 },
    ]);
  }
  if (s.kind === "static") return answer("Not applicable", "This provider does not render a workload HTTP probe for a static site here.");
  if (provider === "gcp") {
    const port = s.port ?? 8080;
    return answer("Cloud Run defaults", "Rendered startup and liveness probes; an unset path selects TCP startup without an HTTP liveness probe.", [
      { label: "Startup", transport: s.healthPath ? "HTTP" : "TCP", path: s.healthPath || undefined, port, intervalSec: 5, timeoutSec: 3, failureThreshold: 24, initialDelaySec: 0 },
      ...(s.healthPath ? [{ label: "Liveness", transport: "HTTP" as const, path: s.healthPath, port, intervalSec: 30, timeoutSec: 5, failureThreshold: 3 }] : []),
    ]);
  }
  if (provider === "azure") {
    if (!s.port || !s.healthPath) return answer("Azure Container Apps", "A port and an HTTP path are required for Zenith to emit readiness and liveness probes.");
    return answer("Azure Container Apps defaults", "Rendered liveness and readiness probes.", ["Readiness", "Liveness"].map(label => ({
      label, transport: "HTTP", path: s.healthPath, port: s.port, intervalSec: 10, timeoutSec: 3, failureThreshold: 3, initialDelaySec: 5,
    })));
  }
  if (provider === "aws" && routed && s.kind === "web" && awsMode) {
    return answer(awsMode === "bridge" ? "AWS deployment defaults" : "AWS Terraform export defaults",
      "These are ALB target-group settings for a routed service, not a measurement of its response.", [{
        label: "Load balancer", transport: "HTTP", path: s.healthPath || "/", port: s.port, accepts: "200–399",
        intervalSec: awsMode === "bridge" ? 15 : 30, timeoutSec: 5, failureThreshold: 3,
        initialDelaySec: awsMode === "bridge" ? 60 : undefined,
      }]);
  }
  if (provider === "oci" && s.kind === "web" && s.port) {
    const path = s.healthPath || "/";
    return answer("OCI defaults", "Rendered container and, when routed, load balancer probes.", [
      { label: "Container", transport: "HTTP", path, port: s.port, intervalSec: 10, timeoutSec: 3, failureThreshold: 3, initialDelaySec: 30 },
      ...(routed ? [{ label: "Load balancer", transport: "HTTP" as const, path, port: s.port, accepts: "200", intervalSec: 10, timeoutSec: 3, failureThreshold: 3 }] : []),
    ]);
  }
  return answer("No defaults confirmed", provider === "aws" && !routed
    ? "This service has no ALB route in the draft, so no load balancer HTTP probe is defined."
    : "Zenith does not have a confirmed probe configuration to display for this provider.");
}
