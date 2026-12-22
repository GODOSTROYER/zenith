/** Copy-safe recovery routes for a read, not evidence about provider health.
 * "transient" means retry is the available path, not that a cause is known.
 * The client error has no verified request identifier; never echo its content.
 */
export type AccountReadFailure = "sign-in" | "forbidden" | "transient";

export function classifyAccountReadFailure(error: unknown): AccountReadFailure {
  const status = error && typeof error === "object" && "status" in error ? error.status : undefined;
  if (status === 401) return "sign-in";
  // This endpoint intentionally gives the same not-found response for a missing
  // or out-of-scope record. Neither can be retried as the last authorized list.
  if (status === 403 || status === 404) return "forbidden";
  return "transient";
}
