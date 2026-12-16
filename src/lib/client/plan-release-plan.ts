"use client";
/**
 * 35b Infrastructure plan — client reads. Both are real, read-only routes:
 *
 * - `GET /api/environments/:id/export` — Terraform/OpenTofu for the deployed
 *   revision when one exists, else the working copy (`source` says which).
 * - `GET /api/environments/:id/drift` — deployed revision vs what the provider
 *   observes; refuses (409) for an environment that was never deployed, so the
 *   screen does not ask in that case.
 */
import { useJson, type Loadable } from "@/lib/client/api";
import type { DriftResponse } from "@/lib/drift";
import type { ExportSource } from "@/lib/view/plan-release-plan";

export interface PlanExportFile {
  path: string;
  content: string;
}

/** Wire shape of `GET /api/environments/:id/export`. */
export interface PlanExportResponse {
  files: PlanExportFile[];
  readme: string;
  provider: string;
  source: ExportSource;
}

export const environmentExportUrl = (environmentId: string) =>
  `/api/environments/${encodeURIComponent(environmentId)}/export`;

export const environmentDriftUrl = (environmentId: string) =>
  `/api/environments/${encodeURIComponent(environmentId)}/drift`;

/** The export, fetched only while `enabled` (the Terraform tab is open). */
export function useEnvironmentExport(environmentId: string | undefined, enabled: boolean): Loadable<PlanExportResponse> {
  return useJson<PlanExportResponse>(enabled && environmentId ? environmentExportUrl(environmentId) : null);
}

/** Drift, fetched only while `enabled` (the Drift tab is open and the environment has a deployed revision). */
export function useEnvironmentDrift(environmentId: string | undefined, enabled: boolean): Loadable<DriftResponse> {
  return useJson<DriftResponse>(enabled && environmentId ? environmentDriftUrl(environmentId) : null);
}
