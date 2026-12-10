"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { useCallback, useState, type ReactNode } from "react";
import { ChevronRight, ShieldCheck } from "lucide-react";
import { MenuItem, MenuNote, Popover } from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import { ScreenLoading } from "./screen-loading";
import { useProjectData } from "./project-context";
import { useShell } from "./shell-context";
import { useChromeSlot } from "./chrome-slot";
import { ManagementModeBadge } from "@/components/deploy/management-mode-selector";
import { Chip } from "@/components/ui/chip";
import { FLAT_FALLBACK_LABEL, SimulatedChip } from "@/components/cost/cost-provenance";
import { pendingChangeCount } from "@/components/cost/running-cost-model";
import { cx, fmtUsd } from "@/lib/format";

/**
 * Cost and pending changes for a bar too narrow to spell both out.
 *
 * It is not a smaller copy of the two labels — it is the same two numbers with
 * their words one keystroke away, so a narrow window loses the sentence and not
 * the fact. CSS decides which of the two forms is displayed, so exactly one of
 * them is in the focus order at any width.
 */
export function ContextSummary({
  cost,
  pending,
  slug,
  environmentName,
}: {
  cost: string;
  pending: number;
  slug: string;
  environmentName?: string;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const where = environmentName ?? "this environment";
  const label =
    `Project context: ${cost} per month estimated, ` +
    (pending > 0 ? `${pending} pending change${pending === 1 ? "" : "s"}` : "no pending changes");

  return (
    <span className="workbench-context-anchor">
      <Popover open={open} onClose={close} label="Project context" width={252}
        trigger={
          <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label}
            onClick={() => setOpen((current) => !current)} className="workbench-context-summary">
            <span className="font-mono tnum" aria-hidden="true">{cost}</span>
            {pending > 0 && (
              <span className="workbench-context-summary-pending tnum" aria-hidden="true">{pending}</span>
            )}
          </button>
        }
      >
        <MenuNote>
          <span className="font-mono tnum text-ink">{cost}</span>/mo est. — estimated monthly
          list-price cost of the working configuration.
        </MenuNote>
        {pending > 0 ? (
          <MenuItem href={`/p/${slug}`} onClick={close} hint={pending} description={`Undeployed in ${where}`}>
            Review pending changes
          </MenuItem>
        ) : (
          <MenuNote>Nothing is waiting to deploy to {where}.</MenuNote>
        )}
      </Popover>
    </span>
  );
}

/** Controls keep their project provider ancestry inside the single context bar. */
export function ProjectChrome({ slug, children }: { slug: string; children: ReactNode }) {
  const { project, environments, selectedEnv, selectedEnvId, setSelectedEnv, changesets } = useProjectData();
  const { boot } = useShell();
  const router = useRouter();
  const slot = useChromeSlot();
  const projects = boot?.projects ?? [];
  const isProd = selectedEnv?.class === "production";
  const changeset = changesets[selectedEnvId];
  const pending = pendingChangeCount(changeset);
  // Catalog-priced for the selected environment's target (deploy.plan's figure); "—" until the payload arrives.
  const cost = fmtUsd(changeset ? changeset.projectedMonthlyUsd : NaN);
  const pricing = changeset?.cost;
  const controls = <div className="workbench-project-context" data-production={isProd}>
    <h1 className="sr-only">{project.name}</h1>
    {projects.length > 1 ? <Select
      aria-label="Project" title={`Project: ${project.name}. Switch project.`}
      className="workbench-project-select" value={project.slug}
      onChange={(event) => { if (event.target.value !== slug) router.push(`/p/${event.target.value}`); }}
      options={projects.map((entry) => ({ value: entry.slug, label: entry.name }))}
    /> : <span className="workbench-project-name" title={project.name}>{project.name}</span>}
    <ChevronRight size={13} className="workbench-context-divider" aria-hidden="true" />
    {environments.length > 0 && <div className={cx("workbench-environment", isProd && "workbench-environment-production")}>
      {isProd && <ShieldCheck size={14} aria-hidden="true" />}
      <Select aria-label="Environment" title={`${selectedEnv?.name ?? "Environment"} · ${selectedEnv?.class ?? ""} · ${selectedEnv?.region ?? ""}`}
        className="workbench-environment-select" value={selectedEnvId} onChange={(event) => setSelectedEnv(event.target.value)}
        options={environments.map((environment) => ({ value: environment.id,
          label: environment.class === "production" && !/production/i.test(environment.name)
            ? `Production · ${environment.name}` : environment.name }))}
      />
    </div>}
    {/* D3: how Zenith runs the selected environment; the Deploys page explains and changes it. */}
    {selectedEnv && <Link href={`/p/${slug}/deploys`} className="hidden shrink-0 items-center md:inline-flex" aria-label={`${selectedEnv.managementMode ? "Management mode" : "Management mode not chosen"} for ${selectedEnv.name}. Open Deploys to see or change it.`}>
      <ManagementModeBadge mode={selectedEnv.managementMode} />
    </Link>}
    <span className="workbench-context-evidence" title={`Estimated monthly list-price cost of the working configuration in ${selectedEnv?.name ?? "this environment"}.${pricing ? ` ${pricing.label}` : ""}`}>
      <span className="font-mono tnum">{cost}</span><span>/mo est.</span>
      {pricing?.simulated && <SimulatedChip className="ml-1" />}
      {pricing?.basis === "flat_fallback" && <Chip tone="warn" className="ml-1">{FLAT_FALLBACK_LABEL}</Chip>}
    </span>
    {pending > 0 && <Link href={`/p/${slug}`} className="workbench-pending" title={`${pending} undeployed changes in ${selectedEnv?.name ?? "this environment"}`}>
      <span className="tnum">{pending}</span><span>pending</span>
    </Link>}
    {/* Same numbers, shown instead of the pair once the bar is under 1190px. */}
    <ContextSummary cost={cost} pending={pending} slug={slug} environmentName={selectedEnv?.name} />
  </div>;
  return <div className="workbench-project-surface" data-production={isProd}>
    {slot && createPortal(controls, slot)}
    <div className="min-h-0 min-w-0 flex-1 bg-bg0">{children}</div>
  </div>;
}

export function ProjectChromeFallback({ loading, message, fix }: { loading: boolean; message?: string; fix?: string }) {
  if (loading) return <ScreenLoading label="project" variant="canvas" />;
  return <div className="grid h-full place-items-center p-6">
    <div className="max-w-[480px] border-t border-line pt-6">
      <p className="mb-3 text-[12px] text-err">Project unavailable</p>
      <h1 className="app-page-title">{message ?? "We couldn’t open this project"}</h1>
      <p className="mt-3 text-[14px] leading-relaxed text-ink-mute">{fix ?? "Check the URL, or choose a project from your workspace overview."}</p>
      <Link href="/overview" className="mt-6 inline-flex min-h-9 items-center text-[13px] font-medium text-signal hover:underline">Return to workspace overview →</Link>
    </div>
  </div>;
}
