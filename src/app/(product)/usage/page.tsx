import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import { Wallet } from "lucide-react";
import { db, runInStoreScope } from "@/lib/db/store";
import { currentWorkspace } from "@/lib/server/context";
import { PageLayout } from "@/components/flow/page-layout";
import { StackBar } from "@/components/ui/stack-bar";
import { ListRow } from "@/components/ui/list-row";
import { Chip } from "@/components/ui/chip";
import { FLAT_FALLBACK_LABEL, SimulatedChip } from "@/components/cost/cost-provenance";
import { cx } from "@/lib/format";
import { money } from "@/lib/view/cost";
import { deriveWorkspaceHome } from "@/lib/server/workspace-home-estimate";
import {
  USAGE_TONE_FILL,
  monthlyCell,
  projectTones,
  servicesLabel,
  simulatedNote,
  usageFootnotes,
  usageSegments,
} from "@/lib/view/workspace-home-usage";
import { HostingCell } from "./_parts/hosting";
import { QUIET_LINK, TEXT_LINK } from "./_parts/link-styles";
import { NoWorkspace } from "./_parts/no-workspace";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Usage" };

/** Project │ Hosting │ Services │ Monthly estimate │ chevron — header and rows share it so the columns align. */
const USAGE_COLUMNS = "minmax(0,1.5fr) minmax(0,1.05fr) minmax(0,0.85fr) minmax(0,0.8fr)";

/** 06 Usage: the workspace's estimated monthly infrastructure cost, by project. */
export default async function UsagePage() {
  return runInStoreScope(renderUsage);
}

async function renderUsage() {
  const workspace = await currentWorkspace();
  if (!workspace) return <NoWorkspace />;
  const home = deriveWorkspaceHome(db(), workspace.id);
  const { projects } = home;
  const tones = projectTones(projects);
  const notes = usageFootnotes(projects);
  const simulated = simulatedNote(home.simulatedUsd);

  return (
    <PageLayout width="document">
      {/* PageHeader wraps its actions under the title on phones; 06 keeps Billing beside "Usage" at 390. */}
      <header className="mb-8 flex items-center justify-between gap-4 sm:mb-10">
        <h1 className="app-page-title min-w-0">Usage</h1>
        <Link href="/usage/billing" className={QUIET_LINK}>
          <Wallet aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
          Billing
        </Link>
      </header>

      {projects.length === 0 ? (
        <p className="border-y border-line py-5 text-[14px] text-ink-mute">
          No projects yet, so nothing to estimate.{" "}
          <Link href="/projects/new" className={TEXT_LINK}>
            New project
          </Link>
        </p>
      ) : (
        <>
          <section aria-labelledby="usage-total" className="mb-10">
            <p id="usage-total" className="text-[15px] text-ink-mute">
              Estimated monthly cost
            </p>
            <p className="mt-3 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <span className="tnum text-[44px] font-semibold leading-none tracking-[-0.03em] text-ink">
                {money(home.totalUsd)}
              </span>
              <span className="text-[15px] text-ink-mute">est. / month</span>
            </p>
            {(simulated || home.fallbackLabels.length > 0) && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-ink-mute">
                {simulated && (
                  <>
                    <SimulatedChip />
                    <span>{simulated}</span>
                  </>
                )}
                {home.fallbackLabels.length > 0 && (
                  <Chip tone="warn" title={home.fallbackLabels.join(" ")}>
                    {FLAT_FALLBACK_LABEL}
                  </Chip>
                )}
              </div>
            )}
            <StackBar
              className="mt-7"
              label="Estimated monthly cost by project"
              segments={usageSegments(projects)}
            />
          </section>

          <section aria-label="Monthly estimate by project">
            <div
              role="presentation"
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 border-b border-line pb-3 text-[14px] text-ink-mute sm:[grid-template-columns:var(--cols)]"
              style={{ "--cols": USAGE_COLUMNS } as CSSProperties}
            >
              <span>Project</span>
              <span className="hidden sm:block">Hosting</span>
              <span className="hidden sm:block">Services</span>
              <span className="pr-7 text-right">Monthly estimate</span>
            </div>
            <ul>
              {projects.map((p) => (
                <ListRow
                  key={p.id}
                  as="li"
                  href={`/usage/billing/${p.slug}`}
                  template={USAGE_COLUMNS}
                  leading={
                    <span
                      aria-hidden="true"
                      className={cx("h-2.5 w-2.5 rounded-full", USAGE_TONE_FILL[tones.get(p.id) ?? "faint"])}
                    />
                  }
                  title={p.name}
                  columns={[<HostingCell key="h" hosting={p.hosting} />, servicesLabel(p.nodeCount)]}
                  trailing={
                    <span className="tnum text-[15px] font-medium text-ink">
                      <span className="sr-only">Estimated </span>
                      {monthlyCell(p.monthlyUsd)}
                    </span>
                  }
                />
              ))}
            </ul>
            <div className="mt-6 space-y-1 text-[13.5px] text-ink-mute">
              {notes.map((n) => (
                <p key={n}>{n}</p>
              ))}
            </div>
          </section>
        </>
      )}
    </PageLayout>
  );
}
