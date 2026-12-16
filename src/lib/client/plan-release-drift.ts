"use client";
/**
 * Drift for one environment, for 47 Infrastructure drift and its restore page.
 *
 * Wraps the one real read, `GET /api/environments/[id]/drift` (read-only end
 * to end), with the same poll interval the Observe drift card uses. A
 * never-deployed environment is not fetched at all: the route would only
 * refuse it (409), and the screen already knows why.
 */
import { useJson, type Loadable } from "@/lib/client/api";
import { DRIFT_POLL_MS, type DriftResponse } from "@/lib/drift";

export function driftUrl(environmentId: string): string {
  return `/api/environments/${encodeURIComponent(environmentId)}/drift`;
}

export function useEnvironmentDrift(environmentId: string | undefined, deployed: boolean): Loadable<DriftResponse> {
  return useJson<DriftResponse>(environmentId && deployed ? driftUrl(environmentId) : null, DRIFT_POLL_MS);
}
