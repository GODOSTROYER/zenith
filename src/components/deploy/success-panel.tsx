"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Gauge, Globe, Receipt, ScrollText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { StatusDot, type DotStatus } from "@/components/ui/status-dot";
import { OrbitMark } from "@/components/shell/wordmark";
import { useProjectData } from "@/components/shell/project-context";
import { useShell } from "@/components/shell/shell-context";
import { SectionTitle } from "@/components/screens/shared";
import { useEnvironmentHealth } from "@/lib/client/environment-health";
import { useJson } from "@/lib/client/api";
import { CostBasisChips, isSimulatedProvider } from "@/components/cost/cost-provenance";
import { pendingChangeCount } from "@/components/cost/running-cost-model";
import { fmtUsd } from "@/lib/format";
import type { Deployment, Revision } from "@/lib/domain/types";
import { rehearsalRunId } from "@/lib/view/serving-address";
import { isDeploymentRehearsal } from "@/lib/view/deployment-result";
import { DeploymentOutputRow } from "./deployment-output-row";


/**
 * Claims the one-time celebration. Side effect — never call this while
 * rendering: StrictMode double-invokes render, which would burn the flag
 * before anything reached the screen. Effects only.
 */
function claimFirstLiveEver(projectId: string): boolean {
  const key = `zenith-first-live-${projectId}`;
  try {
    if (localStorage.getItem(key)) return false;
    localStorage.setItem(key, new Date().toISOString());
    return true;
  } catch {
    return false; // no storage, no celebration — never a broken panel
  }
}

export function SuccessPanel({
  deployment,
  onAddRoute,
}: {
  deployment: Deployment;
  onAddRoute: () => void;
}) {
  const { project, environments, changesets } = useProjectData();
  const selectedEnv = environments.find((env) => env.id === deployment.environmentId);
  const { boot } = useShell();
  // Only ever flips on: StrictMode's second pass finds the flag already burned
  // and leaves the celebration that is currently on screen alone.
  const [celebrate, setCelebrate] = useState(false);
  useEffect(() => {
    if (claimFirstLiveEver(project.id)) setCelebrate(true);
  }, [project.id]);
  // Current health cannot be attributed to an older deployment on the same environment.
  const { data: health, error: healthError } = useEnvironmentHealth(deployment.environmentId, deployment.revisionId, 10_000);

  // What this environment now runs — the deployed revision, not the working
  // copy that may already have moved on.
  const { data: deployed } = useJson<{ revision: Revision }>(
    `/api/revisions/${deployment.revisionId}`
  );

  // The current provider alone does not establish what an old workflow did.
  const connection = boot?.connections.find((c) => c.id === selectedEnv?.connectionId);
  const simulated = isDeploymentRehearsal(deployment, connection?.provider);

  const urls = deployment.outputs.filter((o) => o.kind === "url" || o.kind === "hostname");
  const others = deployment.outputs.filter((o) => o.kind !== "url" && o.kind !== "hostname");
  const pending = changesets[deployment.environmentId];
  // Only once the project payload agrees this revision is the live one; until
  // then its changeset still counts the changes this deployment just applied.
  const settled = selectedEnv?.deployedRevisionId === deployment.revisionId;
  // The deployed revision, priced on the server for this environment's
  // provider and region (`changeset.cost.currentMonthlyUsd`), never the
  // flat-rate table in the browser.
  const liveCost = settled ? pending?.cost?.currentMonthlyUsd : undefined;
  const costSimulated = pending?.cost?.simulated ?? isSimulatedProvider(connection?.provider);
  const runningCostHref = `/p/${project.slug}/observe?env=${encodeURIComponent(deployment.environmentId)}#running-cost`;
  const pendingCount = settled ? pendingChangeCount(pending) : 0;
  const services = deployed?.revision.manifest.services ?? [];

  return (
    <div className="animate-enter space-y-5">
      <div className="flex items-center gap-3">
        <OrbitMark size={36} draw={celebrate} className="text-signal" />
        <div>
          <h2 className="app-page-title">
            {simulated ? "Simulation complete." : "Deployment complete."}
          </h2>
          <p className="mt-1.5 text-[13px] text-ink-mute">
            {deployment.changeSummary} on {selectedEnv?.name ?? "this environment"}
            {simulated ? " · simulated environment" : ""}.
          </p>
        </div>
      </div>

      {urls.length > 0 ? (
        <ul className="overflow-hidden rounded-card border border-line bg-bg1">
          {urls.map((o) => (
            <DeploymentOutputRow key={o.key} output={o} envSimulated={simulated} deploymentId={rehearsalRunId(deployment)} />
          ))}
        </ul>
      ) : (
        <p className="rounded-card border border-line bg-bg1 px-4 py-3 text-[13px] text-ink-mute">
          This deployment returned no web addresses. Inspect any provider outputs below, or open Observe for this environment’s available signals.
        </p>
      )}

      {others.length > 0 && (
        <ul className="overflow-hidden rounded-card border border-line bg-bg1">
          {others.map((o) => (
            <DeploymentOutputRow key={o.key} output={o} envSimulated={simulated} />
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {(healthError || health?.state === "unavailable") && <span className="text-[12px] text-ink-mute">{health?.message ?? "Health unavailable · Open Observe for details."}</span>}
        {health?.services &&
          Object.entries(health.services).map(([serviceId, h]) => {
            const name = services.find((s) => s.id === serviceId)?.name ?? serviceId;
            const dot: DotStatus = h.status === "ok" ? "ok" : "warn";
            return (
              <Chip
                key={serviceId}
                tone={h.status === "ok" ? "ok" : "warn"}
                icon={<StatusDot status={dot} size={6} />}
                title={`${h.replicasReady}/${h.replicasDesired} ready · ${h.latencyMs}ms${health.simulated ? " — simulated health" : ""}.`}
              >
                {name} {h.replicasReady}/{h.replicasDesired}{health.simulated ? " · simulated" : ""}
              </Chip>
            );
          })}
        <span className="tnum ml-auto text-right font-mono text-[12.5px] text-ink-mute">
          {liveCost === undefined ? (
            settled && pending && !pending.cost ? (
              <Link href={runningCostHref} className="text-ink-faint underline decoration-line underline-offset-4 hover:text-ink">see the estimated running cost</Link>
            ) : (
              <span className="text-ink-faint">pricing this revision…</span>
            )
          ) : (
            <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
              <span>
                deployed {fmtUsd(liveCost)}
                <span className="text-ink-faint">/mo est.</span>
              </span>
              <CostBasisChips cost={pending?.cost} simulated={costSimulated} className="font-sans" />
            </span>
          )}
          {/* The working copy is a different system from the one that just
              went live; its cost is never folded into the number above. */}
          {pendingCount > 0 && (
            <span className="block text-[11.5px] text-ink-faint">
              working copy {fmtUsd(pending.totalCostDeltaUsd, { sign: true })}/mo est. in {pendingCount}{" "}
              pending change{pendingCount === 1 ? "" : "s"}
            </span>
          )}
        </span>
      </div>

      <div className="space-y-2 border-t border-line pt-4">
        <SectionTitle>Next</SectionTitle>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="quiet"
            icon={<Globe className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={onAddRoute}
          >
            Add a custom domain
          </Button>
          <Link href={`/p/${project.slug}/observe`} className="ui-button inline-flex h-8 items-center justify-center gap-1.5 rounded-ctl border border-line bg-bg2 px-2.5 text-[12.5px] font-medium text-ink transition-colors duration-[var(--dur-fast)] hover:border-line-strong hover:bg-inset">
            <ScrollText className="h-3.5 w-3.5" aria-hidden="true" />
            Watch the logs
          </Link>
          <Link href={runningCostHref} className="ui-button inline-flex h-8 items-center justify-center gap-1.5 rounded-ctl border border-line bg-bg2 px-2.5 text-[12.5px] font-medium text-ink transition-colors duration-[var(--dur-fast)] hover:border-line-strong hover:bg-inset">
            <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
            Estimated running cost
          </Link>
          <Link href={`/p/${project.slug}/settings`} className="ui-button inline-flex h-8 items-center justify-center gap-1.5 rounded-ctl border border-line bg-bg2 px-2.5 text-[12.5px] font-medium text-ink transition-colors duration-[var(--dur-fast)] hover:border-line-strong hover:bg-inset">
            <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
            {selectedEnv?.policies.budgetUsdMonthly ? "Review the budget" : "Set a monthly budget"}
          </Link>
        </div>
      </div>
    </div>
  );
}
