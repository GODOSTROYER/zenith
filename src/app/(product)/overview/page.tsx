import type { Metadata } from "next";
import Link from "next/link";
import { Boxes } from "lucide-react";
import { db, readAuditPageAsync, runInStoreScope } from "@/lib/db/store";
import { environmentPricer } from "@/lib/cost/environment";
import { estimateManifestCost } from "@/lib/cost/estimate";
import { diffManifests } from "@/lib/domain/graph";
import { emptyManifest, type Deployment, type AnyManifest } from "@/lib/domain/types";
import { fmtUsd } from "@/lib/format";
import { currentWorkspace } from "@/lib/server/context";
import { EmptyState } from "@/components/ui/empty-state";
import { TimeAgo } from "@/components/ui/time-ago";
import { ActorDot } from "@/components/screens/shared";
import { FLAT_FALLBACK_LABEL, SimulatedChip } from "@/components/cost/cost-provenance";
import { pendingChangeCount } from "@/components/cost/running-cost-model";
import { Chip } from "@/components/ui/chip";
import { Greeting } from "./greeting";
import { LiveRefresh } from "./live-refresh";
import { ProjectGrid } from "./project-grid";
import { envStatus, type EnvRow, type ProjectRow } from "./rows";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Overview" };

/** Rows in the activity panel. Small, because the trail screen is one click away. */
const ACTIVITY_ROWS = 10;

/** A Link that has to look like the primary Button; the kit has no `asChild`. */
const PRIMARY_LINK =
  "inline-flex h-9 items-center rounded-ctl bg-signal px-3.5 text-[13px] font-medium text-on-signal transition-colors hover:bg-signal-strong";

/**
 * Everything on this screen is one workspace's, and it is read here rather
 * than in the component so the whole read happens inside one store scope.
 *
 * `runInStoreScope` is what `route()` is for an API request: on Postgres it
 * prefetches the signed-in caller's workspace slice before the body runs, so
 * `currentWorkspace()` — itself a `db()` reader — and every read after it see
 * one view that belongs to this person. Without it a Postgres render would
 * either throw (nothing primed) or, worse before that refusal existed, answer
 * out of the file store.
 */
export default async function OverviewPage() {
  return runInStoreScope(renderOverview);
}

async function renderOverview() {
  // The workspace the browser is in — the same resolution /api uses, so this
  // screen and the shell above it can never be looking at different ones.
  const workspace = await currentWorkspace();
  const data = db();

  if (!workspace)
    return (
      <div className="mx-auto max-w-[560px] py-24">
        <EmptyState
          icon={<Boxes className="h-5 w-5" />}
          title="No workspace yet"
          body="Zenith needs a workspace before it can hold projects, connections and history."
          action={
            <Link
              href="/onboarding"
              className={PRIMARY_LINK}
            >
              Set up Zenith
            </Link>
          }
        />
      </div>
    );

  const projects = data.projects.filter((p) => p.workspaceId === workspace.id);
  const revisions = new Map(data.revisions.map((r) => [r.id, r]));

  /** latest deployment per environment — drives the health dot on each chip */
  const latestDeploy = new Map<string, Deployment>();
  /** latest *finished* deployment per environment — "last deployed" is not "last attempted" */
  const lastSuccess = new Map<string, Deployment>();
  for (const dep of data.deployments) {
    const cur = latestDeploy.get(dep.environmentId);
    if (!cur || cur.createdAt < dep.createdAt) latestDeploy.set(dep.environmentId, dep);
    if (dep.status !== "succeeded") continue;
    const won = lastSuccess.get(dep.environmentId);
    if (!won || (won.endedAt ?? won.createdAt) < (dep.endedAt ?? dep.createdAt))
      lastSuccess.set(dep.environmentId, dep);
  }

  /** deployed cost that runs on Sandbox or LocalStack: estimated, never billed */
  let simulatedDeployedUsd = 0;
  /** reasons any figure on this screen fell back to the flat-rate table */
  const fallbacks = new Set<string>();

  const rows: ProjectRow[] = projects.map((p) => {
    const envs = data.environments.filter((e) => e.projectId === p.id);
    let deployedUsd = 0;
    /** the working copy priced for one of its environments (production first) */
    let working: number | undefined;
    let workingFromProd = false;
    let lastDeployedAt: string | undefined;

    const environments: EnvRow[] = envs.map((e) => {
      const connection = data.connections.find((c) => c.id === e.connectionId);
      const providerLabel = connection?.provider === "sandbox" ? "Sandbox · simulated"
        : connection?.provider === "localstack" ? "LocalStack · may include simulation"
        : connection?.provider === "aws" ? "AWS Preview · plan and export"
        : connection?.provider ?? "Connection unavailable";
      const deployed: AnyManifest | undefined = e.deployedRevisionId
        ? revisions.get(e.deployedRevisionId)?.manifest
        : undefined;
      // The same diff the project screen shows, against what this env runs,
      // priced from the dated catalog for this environment's provider/region.
      const changeset = diffManifests(deployed ?? emptyManifest(), p.workingManifest, environmentPricer(e));
      if (changeset.cost?.basis === "flat_fallback") fallbacks.add(changeset.cost.label);
      if (deployed) {
        const usd = changeset.cost?.currentMonthlyUsd ?? 0;
        deployedUsd += usd;
        if (changeset.cost?.simulated) simulatedDeployedUsd += usd;
      }
      if (working === undefined || (!workingFromProd && e.class === "production")) {
        working = changeset.projectedMonthlyUsd;
        workingFromProd = e.class === "production";
      }
      const done = lastSuccess.get(e.id);
      const at = done?.endedAt ?? done?.createdAt;
      if (at && (!lastDeployedAt || lastDeployedAt < at)) lastDeployedAt = at;
      const revision = e.deployedRevisionId
        ? `r${revisions.get(e.deployedRevisionId)?.number ?? "?"}`
        : null;
      return {
        id: e.id,
        name: e.name,
        klass: e.class,
        region: e.region,
        providerLabel,
        ...envStatus(e, latestDeploy.get(e.id)),
        revision,
        pending: pendingChangeCount(changeset),
        lastDeployedAt: at,
        projectedUsd: changeset.projectedMonthlyUsd,
        budgetUsd: e.policies.budgetUsdMonthly,
      };
    });

    return {
      id: p.id,
      name: p.name,
      slug: p.slug,
      // No environment yet: the AWS us-east-1 list price, the catalog's default.
      workingUsd: working ?? estimateManifestCost(p.workingManifest, { provider: "aws", region: "us-east-1", simulated: false }).totalUsd,
      deployedUsd: Math.round(deployedUsd * 100) / 100,
      openFindings: data.findings.filter((f) => f.projectId === p.id && f.status === "open").length,
      pending: environments.reduce((n, e) => Math.max(n, e.pending), 0),
      environments,
      lastDeployedAt,
    };
  });

  const workspaceWorking = Math.round(rows.reduce((n, r) => n + r.workingUsd, 0) * 100) / 100;
  const workspaceDeployed = Math.round(rows.reduce((n, r) => n + r.deployedUsd, 0) * 100) / 100;

  /**
   * The workspace trail, not one project's — every row says which project it
   * belongs to, so "whichever project sorted first" is never implied.
   */
  const names = new Map(projects.map((p) => [p.id, p]));
  const activity = (
    await readAuditPageAsync({ workspaceId: workspace.id, limit: ACTIVITY_ROWS })
  ).events;

  return (
    <div className="product-page mx-auto h-full w-full max-w-[1320px] overflow-y-auto">
      <LiveRefresh />
      <header className="mb-7 flex flex-wrap items-end justify-between gap-x-8 gap-y-4 border-b border-line pb-6">
        <div>
          {/* The workspace is what this screen is about; the greeting is context. */}
          <h1 className="app-page-title break-words">
            {workspace.name}
          </h1>
          <p className="mt-1 text-[14px] text-ink-mute">
            <Greeting /> — {projects.length} project{projects.length === 1 ? "" : "s"}
          </p>
        </div>
        {projects.length > 0 && (
          <div className="flex flex-wrap gap-x-8 gap-y-3">
            <p
              className="tnum font-mono text-[18px] text-ink"
              title="Estimated monthly cost of every project's working system definition, at list prices for its production environment (or its first environment)."
            >
              {fmtUsd(workspaceWorking)}
              <span className="mt-1 block font-sans text-[12px] text-ink-faint">Working / month · estimate</span>
            </p>
            <p
              className="tnum font-mono text-[18px] text-ink"
              title="Estimated monthly cost of what this workspace is actually running now, at list prices for each environment's provider and region."
            >
              {fmtUsd(workspaceDeployed)}
              <span className="mt-1 block font-sans text-[12px] text-ink-faint">Deployed / month · estimate</span>
              {simulatedDeployedUsd > 0 && (
                <span className="mt-1 flex flex-wrap items-center gap-1.5 font-sans text-[12px] text-ink-faint">
                  <SimulatedChip />
                  {fmtUsd(Math.round(simulatedDeployedUsd * 100) / 100)} of it
                </span>
              )}
            </p>
            {fallbacks.size > 0 && (
              <span className="self-start">
                <Chip tone="warn" title={[...fallbacks].join(" ")}>{FLAT_FALLBACK_LABEL}</Chip>
              </span>
            )}
          </div>
        )}
      </header>

      {projects.length === 0 ? (
        <EmptyState
          icon={<Boxes className="h-5 w-5" />}
          title="Nothing running yet"
          body="Start from a blueprint, import a docker-compose file, or begin with an empty system."
          action={
            <Link
              href="/onboarding?step=3"
              className={PRIMARY_LINK}
            >
              Create your first project
            </Link>
          }
        />
      ) : (
        <div className="space-y-9">
          <ProjectGrid projects={rows} />

          {activity.length > 0 && (
            <aside aria-label="Recent workspace activity">
              <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-[18px] font-medium text-ink">
                Recent activity
              </h2><p className="text-[12px] text-ink-faint">Latest {activity.length} workspace events · open a project for its full trail</p></div>
                <ul className="grid border-y border-line lg:grid-cols-2">
                  {activity.map((e) => {
                    const project = e.projectId ? names.get(e.projectId) : undefined;
                    return (
                      <li
                        key={e.id}
                        className="flex min-w-0 items-start gap-2.5 border-b border-line py-3 pr-5 last:border-b-0 lg:even:border-l lg:even:pl-5 lg:[&:nth-last-child(2)]:border-b-0"
                      >
                        <span className="mt-1.5">
                          <ActorDot actor={e.actor} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="line-clamp-2 text-[13px] leading-relaxed text-ink" title={e.summary}>
                            {e.summary}
                          </p>
                          <p className="mt-1 break-words text-[12px] text-ink-faint">
                            {project ? (
                              <Link
                                href={`/p/${project.slug}/activity`}
                                title={`Full activity trail for ${project.name}`}
                                className="text-signal hover:underline"
                              >
                                {project.name}
                              </Link>
                            ) : (
                              "workspace"
                            )}{" "}
                            · {e.actor.name} · <span className="font-mono">{e.actionId}</span> · <TimeAgo iso={e.ts} />
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
