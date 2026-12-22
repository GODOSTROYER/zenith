"use client";
import { useJson } from "./api";
import type { ServiceHealth } from "@/lib/logsim";

export interface EnvironmentHealth {
  environmentId: string;
  revisionId: string | null;
  provider: { id: string; displayName: string };
  state: "simulated" | "unavailable" | "not_deployed";
  simulated: boolean;
  source: "local_sandbox" | null;
  generatedBy: string | null;
  /** Only explicit local simulation receives a generation timestamp and scoped product identifiers. */
  generatedAt?: string;
  sampleScope?: {workspaceId:string;projectId:string;connectionId:string};
  message: string;
  services: Record<string, ServiceHealth>;
}

/** Don't carry a previous environment or revision's health into the next paint. */
export function useEnvironmentHealth(environmentId?: string, revisionId?: string, refreshMs = 5000) {
  const url = environmentId && revisionId
    ? "/api/health/" + encodeURIComponent(environmentId) + "?rev=" + encodeURIComponent(revisionId)
    : null;
  const read = useJson<EnvironmentHealth>(url, refreshMs);
  const data = !read.error && read.data && url && read.data.environmentId === environmentId && read.data.revisionId === revisionId
    ? read.data : undefined;
  // An affirmative but wrong-scope snapshot is unusable, not a read that is still pending.
  return { ...read, data, loading: !!url && !data && !read.error && (read.loading || read.data === undefined) };
}
