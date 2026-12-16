import type { Metadata } from "next";
import Link from "next/link";
import { GitBranch, History, Plus } from "lucide-react";
import { db, runInStoreScope } from "@/lib/db/store";
import { currentWorkspace } from "@/lib/server/context";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { ListRow } from "@/components/ui/list-row";
import { Callout } from "@/components/ui/callout";
import { Chip } from "@/components/ui/chip";
import { FLAT_FALLBACK_LABEL, SimulatedChip } from "@/components/cost/cost-provenance";
import { money } from "@/lib/view/cost";
import { deriveWorkspaceHome } from "@/lib/view/workspace-home-estimate";
import { projectSubline, simulatedNote, usageFootnotes } from "@/lib/view/workspace-home-usage";
import { planCrumb, standingBanner } from "@/lib/view/workspace-home-billing";
import { HostingMarker } from "../_parts/hosting";
import { TEXT_LINK } from "../_parts/link-styles";
import { NoWorkspace } from "../_parts/no-workspace";
import { readBilling } from "../_parts/read-billing";
import { BillingSummaryCard, Receipts, SpendingAlerts } from "./billing-client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Usage & billing" };

/** 42 state 1: plan and payments (billing read + stubs) beside the real per-project estimates. */
export default async function UsageBillingPage() {
  return runInStoreScope(renderBilling);
}

async function renderBilling() {
  const workspace = await currentWorkspace();
  if (!workspace) return <NoWorkspace />;
  const home = deriveWorkspaceHome(db(), workspace.id);
  const state = await readBilling(workspace.id);
  const banner = standingBanner(state);
  const simulated = simulatedNote(home.simulatedUsd);
  const now = new Date().toISOString().slice(0, 10);

  return (
    <PageLayout width="document">
      <PageHeader
        back={{ href: "/usage", label: "Usage" }}
        secondaryActions={
          <Link
            href="/workspace/audit?category=billing"
            className="-mx-1.5 inline-flex min-h-8 items-center gap-2 rounded-ctl px-1.5 text-[14px] font-medium text-ink transition-colors hover:text-signal-text [@media(pointer:coarse)]:min-h-11"
          >
            <History aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
            Audit log
          </Link>
        }
        title="Usage & billing"
        meta={[workspace.name, planCrumb(state)]}
        metaSeparator="/"
      />

      {banner && (
        <Callout tone={banner.tone} title={banner.title} className="mb-6">
          <p>{banner.body}</p>
        </Callout>
      )}

      <BillingSummaryCard
        workspaceId={workspace.id}
        planName={state.mode === "managed" ? state.planName : null}
        billingEnabled={state.mode !== "disabled"}
        now={now}
      />

      <div className="mt-10 grid grid-cols-1 items-start gap-10 lg:grid-cols-[minmax(0,1.36fr)_minmax(0,1fr)] lg:gap-12">
        <section aria-labelledby="monthly-estimates" className="min-w-0">
          <div className="flex min-h-8 items-center justify-between gap-3 border-b border-line pb-3">
            <h2 id="monthly-estimates" className="text-[18px] font-semibold text-ink">
              Monthly estimates
            </h2>
            <span className="text-[14px] text-ink-mute">By project</span>
          </div>
          {home.projects.length === 0 ? (
            <p className="border-b border-line py-4 text-[14px] text-ink-mute">
              No projects yet.{" "}
              <Link href="/projects/new" className={TEXT_LINK}>
                New project
              </Link>
            </p>
          ) : (
            <ul>
              {home.projects.map((p) => {
                const empty = p.nodeCount === 0 && p.environments.every((e) => !e.deployed);
                const Icon = empty ? Plus : GitBranch;
                return (
                  <ListRow
                    key={p.id}
                    as="li"
                    href={`/usage/billing/${p.slug}`}
                    leading={<Icon aria-hidden="true" className="h-[18px] w-[18px] text-ink-mute" strokeWidth={1.6} />}
                    title={p.name}
                    subtitle={
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <span className="truncate">{projectSubline(p)}</span>
                        {p.hosting && !empty && <HostingMarker hosting={p.hosting} className="shrink-0" />}
                      </span>
                    }
                    trailing={
                      <span className="tnum whitespace-nowrap text-[15px] font-medium text-ink">
                        <span className="font-normal text-ink-mute">est. </span>
                        {money(p.monthlyUsd, { perMonth: true })}
                      </span>
                    }
                  />
                );
              })}
            </ul>
          )}
          <div className="mt-4 space-y-1 text-[13.5px] text-ink-mute">
            <p>{usageFootnotes(home.projects).join(" ")}</p>
            {(simulated || home.fallbackLabels.length > 0) && (
              <p className="flex flex-wrap items-center gap-2 pt-1">
                {simulated && (
                  <>
                    <SimulatedChip />
                    <span>
                      {money(home.totalUsd)} in total; {simulated}.
                    </span>
                  </>
                )}
                {home.fallbackLabels.length > 0 && (
                  <Chip tone="warn" title={home.fallbackLabels.join(" ")}>
                    {FLAT_FALLBACK_LABEL}
                  </Chip>
                )}
              </p>
            )}
          </div>
        </section>

        <div className="min-w-0 space-y-10">
          <SpendingAlerts workspaceId={workspace.id} />
          <Receipts workspaceId={workspace.id} billing={state} />
        </div>
      </div>
    </PageLayout>
  );
}
