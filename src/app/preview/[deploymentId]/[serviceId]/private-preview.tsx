"use client";
import Link from "next/link";
import type { Deployment } from "@/lib/domain/types";
import { useJson } from "@/lib/client/api";
import { rehearsalRunId, rehearsalPreviewHref } from "@/lib/view/serving-address";

/**
 * In hosted installations the scoped deployment endpoint owns authentication,
 * workspace membership and project lookup. The server route never fetches
 * deployment rows by ID for a visitor. Provider addresses and raw outputs
 * aren't needed for this local rehearsal screen, even for a signed-in caller.
 */
export function PrivateRehearsalPreview({ deploymentId, serviceId }: { deploymentId: string; serviceId: string }) {
  const valid = [deploymentId, serviceId].every(id => id && !/[^a-zA-Z0-9_-]/.test(id));
  const response = useJson<{ deployment: Deployment }>(valid ? `/api/deployments/${encodeURIComponent(deploymentId)}` : null);
  const run = response.data?.deployment;
  const confirmed = valid && !response.error && run?.id === deploymentId && run.outputs.some(output =>
    output.targetId === serviceId && rehearsalPreviewHref(output, rehearsalRunId(run)) !== undefined);
  const loading = valid && !response.error && response.loading && !confirmed;
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-4 px-6">
      <h1 className="app-page-title">{confirmed ? "Simulated preview" : loading ? "Checking preview…" : "Preview unavailable"}</h1>
      <p className="text-sm text-ink-mute">
        {confirmed ? "This deployment recorded a local rehearsal for this service. No public website is served here."
          : loading ? "Checking the deployment in your signed-in workspace."
          : "No recorded rehearsal is available to you here. Open the deployment from your workspace to check its outputs."}
      </p>
      <Link href="/overview" className="text-sm font-medium text-signal-text">Back to Zenith</Link>
    </main>
  );
}
