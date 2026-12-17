"use client";
import { useJson } from "@/lib/client/api";
import type { CatalogEstimate } from "@/lib/stubs/catalog";
import type { EnvironmentEstimate } from "@/lib/stubs/environments";
import type { SizePrice } from "@/lib/stubs/plan";
import type { RevisionEstimate } from "@/lib/stubs/revisions";

const forEnvironment = (id: string, params: Record<string,string>) =>
  `/api/environments/${encodeURIComponent(id)}/planning-estimates?${new URLSearchParams(params)}`;

export function useSizePrices(envId?: string, hash?: string, node?: string) {
  const result = useJson<{ prices: (SizePrice & { label: string; totalMonthlyUsd: number })[] }>(
    envId && hash && node ? forEnvironment(envId, { kind: "sizes", expectedHash: hash, node }) : null);
  return { ...result, data: result.data?.prices };
}

export function useCatalogPrices(envId?: string, hash?: string) {
  const result = useJson<{ items: (CatalogEstimate & { label: string })[] }>(
    envId && hash ? forEnvironment(envId, { kind: "catalog", expectedHash: hash }) : null);
  return { ...result, data: result.data?.items };
}

export function useRevisionEstimate(envId?: string, revision?: string) {
  return useJson<RevisionEstimate & { basis: string }>(
    envId && revision ? forEnvironment(envId, { kind: "revision", revision }) : null);
}

export function useEnvironmentEstimate(project: string, hash: string, connection?: string, region?: string) {
  return useJson<EnvironmentEstimate & { label: string; sharedMonthlyUsd: number }>(connection && region
    ? `/api/projects/${encodeURIComponent(project)}/environment-estimate?${new URLSearchParams({ connection, region, expectedHash: hash })}` : null);
}
