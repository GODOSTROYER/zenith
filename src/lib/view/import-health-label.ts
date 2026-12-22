const publicHealthRoutes = new Set([
  "/", "/health", "/healthz", "/ready", "/readyz", "/live", "/livez", "/status",
  "/_health", "/_healthz", "/health/live", "/health/ready", "/api/health", "/api/healthz",
  "/api/ready", "/api/readyz", "/actuator/health", "/actuator/health/liveness",
  "/actuator/health/readiness",
]);
/** Only fixed, non-sensitive relative routes may be displayed; arbitrary URLs or
 * custom routes can encode private names or credentials. Never attempt a probe. */
export function safeImportHealthLabel(value?: string): string | undefined {
  return typeof value==="string" && publicHealthRoutes.has(value) ? value : undefined;
}
