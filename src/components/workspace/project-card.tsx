/**
 * One project on the Projects home (01).
 *
 * Desktop: header (name + status), the service-graph thumbnail, footer
 * (provider · N services, est. $/mo). Phone: the same facts side by side —
 * text left, thumbnail right — as drawn.
 *
 * The whole card opens the project: the name is the link and stretches over
 * the card, so the empty card's "Add your first service" can be a second,
 * separate link without nesting anchors.
 *
 * Honesty (PLAN D2): every figure says "est."; Sandbox / LocalStack say
 * "Simulated", AWS says "Preview"; a project that has never been deployed
 * shows "Not deployed" instead of a price (drafts are not priced here).
 */
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cx } from "@/lib/format";
import { Chip } from "@/components/ui/chip";
import { StatusBadge } from "@/components/ui/status-badge";
import { StatusDot } from "@/components/ui/status-dot";
import { ProviderMark } from "@/components/marks/provider-mark";
import { StarterStackIllustration } from "@/components/marks/starter-stack";
import { money } from "@/lib/view/cost";
import {
  PROJECT_STATUS_TONE,
  PROJECT_STATUS_WORD,
  type HomeProject,
  type HostingView,
} from "@/lib/view/workspace-home-model";
import { CANVAS_GROUND, ProjectCardThumbnail } from "./project-card-thumbnail";

export const servicesWord = (n: number): string => (n === 0 ? "No services" : n === 1 ? "1 service" : `${n} services`);

export const PRICE_TITLE =
  "Estimated monthly cost of what this project runs, at list prices for each environment's provider and region. Not a bill.";
export const SIMULATED_TITLE =
  "Sandbox and LocalStack run nothing billable. The figure is what the same system would cost on the priced cloud.";
export const NOT_DEPLOYED_TITLE =
  "Nothing is deployed yet, so nothing is priced here. The draft's estimate is on the project.";
export const PREVIEW_TITLE = "AWS is in Preview: Zenith plans and exports for it; see Limitations.";

/** "est. $65/mo", "Not deployed", or null for an empty project. */
export function priceText(p: Pick<HomeProject, "basis" | "monthlyUsd" | "status">): string | null {
  if (p.status === "empty") return null;
  // Whole dollars, as drawn: it is an estimate, and cents would claim a precision it lacks.
  return p.basis === "deployed" ? `est. ${money(Math.round(p.monthlyUsd), { perMonth: true })}` : "Not deployed";
}

/** Provider mark + honest word, with the Simulated / Preview marker beside it. */
export function HostingLabel({ hosting }: { hosting: HostingView | null }) {
  if (!hosting) return <span className="text-ink-mute">No environment</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      {hosting.mark && (
        <span className="inline-flex shrink-0">
          <ProviderMark provider={hosting.mark} size={16} />
        </span>
      )}
      <span className="truncate font-medium text-ink" title={hosting.availability ? PREVIEW_TITLE : undefined}>
        {hosting.label}
      </span>
      <HostingMarkers hosting={hosting} />
    </span>
  );
}

/** "Simulated" for Sandbox / LocalStack, "Preview" for AWS — never omitted beside a price. */
export function HostingMarkers({ hosting }: { hosting: HostingView }) {
  return (
    <>
      {hosting.simulated && (
        <Chip tone="info" title={SIMULATED_TITLE} className="shrink-0">
          Simulated
        </Chip>
      )}
      {hosting.availability && (
        <Chip title={PREVIEW_TITLE} className="shrink-0">
          {hosting.availability}
        </Chip>
      )}
    </>
  );
}

export function ProjectCard({ project: p, resumeGithub = false }: { project: HomeProject; resumeGithub?: boolean }) {
  const empty = p.status === "empty";
  const word = PROJECT_STATUS_WORD[p.status];
  const tone = PROJECT_STATUS_TONE[p.status];
  const price = priceText(p);
  const href = `/p/${p.slug}`;

  return (
    <article
      data-tour="project-card"
      data-project={p.slug}
      className={cx(
        "project-card group relative grid min-w-0 overflow-hidden rounded-card border border-line bg-bg2 transition-colors",
        "grid-cols-[minmax(0,1fr)_minmax(0,46%)] grid-rows-[auto_1fr]",
        "sm:grid-cols-1 sm:grid-rows-[auto_164px_auto]",
        "has-[a:focus-visible]:border-line-strong"
      )}
    >
      <header className="flex min-w-0 flex-col gap-1.5 px-4 pt-4 sm:h-[58px] sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:border-b sm:border-line sm:px-5 sm:pt-0">
        <h2 className="min-w-0 truncate text-[18px] font-semibold leading-6 text-ink">
          <Link
            href={href}
            className="after:absolute after:inset-0 after:z-[1] after:rounded-card focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-[var(--focus)]"
          >
            {p.name}
          </Link>
        </h2>
        <span className="hidden shrink-0 sm:block">
          <StatusBadge tone={tone}>{word}</StatusBadge>
        </span>
        {/* phone: the status as a dot beside the count, the word kept for everyone but Online */}
        <span className="block text-[14px] leading-5 text-ink-mute sm:hidden">
          {!empty && (
            <span aria-hidden="true" className="mr-1.5 inline-flex align-middle">
              <StatusDot status={tone} size={6} />
            </span>
          )}
          {!empty && (p.status === "online" ? <span className="sr-only">{word} · </span> : <span className="text-ink">{word} · </span>)}
          <span className="inline-block whitespace-nowrap">{servicesWord(p.nodeCount)}</span>
        </span>
      </header>

      {empty ? (
        <div
          aria-hidden="true"
          className="row-span-2 flex items-center justify-center overflow-hidden px-2 border-l border-line bg-canvas sm:row-span-1 sm:border-b sm:border-l-0"
          style={CANVAS_GROUND}
        >
          <StarterStackIllustration size="sm" ground={false} />
        </div>
      ) : (
        <ProjectCardThumbnail
          graph={p.graph}
          className="row-span-2 min-h-[124px] border-l border-line sm:row-span-1 sm:min-h-0 sm:border-b sm:border-l-0"
        />
      )}

      {empty ? (
        <footer className="flex items-end px-4 pb-4 pt-3 sm:items-center sm:px-5 sm:py-0 sm:h-16">
          <Link
            href={`/p/${p.slug}/setup${resumeGithub ? "/github" : ""}`}
            prefetch={false}
            aria-label={resumeGithub ? `Resume GitHub import for ${p.name}` : undefined}
            className={cx("relative z-[2] inline-flex items-center gap-2 rounded-ctl text-[14px] font-semibold text-signal-text hover:underline underline-offset-4 sm:flex sm:w-full sm:justify-between", resumeGithub && "min-h-9 underline")}
          >
            {resumeGithub ? <span>Resume GitHub import</span> : <><span className="sm:hidden">Add a service</span>
            <span className="hidden sm:inline">Add your first service</span></>}
            <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" />
          </Link>
        </footer>
      ) : (
        <footer className="flex min-w-0 flex-wrap content-center items-center gap-x-1.5 gap-y-1.5 self-end px-4 pb-4 pt-3 text-[14px] text-ink-mute sm:min-h-16 sm:self-auto sm:px-5 sm:py-2">
          {p.hosting ? (
            <>
              {p.hosting.mark && (
                <span className="hidden shrink-0 sm:inline-flex">
                  <ProviderMark provider={p.hosting.mark} size={16} />
                </span>
              )}
              <span
                className="shrink-0 whitespace-nowrap font-medium text-ink"
                title={p.hosting.availability ? PREVIEW_TITLE : undefined}
              >
                {p.hosting.label}
              </span>
              {/* on phones the markers take their own line under "Sandbox · est. $…" */}
              {(p.hosting.simulated || p.hosting.availability) && (
                <span className="order-last flex basis-full gap-1 sm:order-none sm:basis-auto">
                  <HostingMarkers hosting={p.hosting} />
                </span>
              )}
            </>
          ) : (
            <span className="shrink-0 whitespace-nowrap">No environment</span>
          )}
          <span className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap sm:inline-flex">
            <span aria-hidden="true" className="text-ink-faint">·</span>
            {servicesWord(p.nodeCount)}
          </span>
          {price && (
            <span className="flex shrink-0 items-center gap-1.5 sm:ml-auto">
              <span aria-hidden="true" className="text-ink-faint sm:hidden">·</span>
              <span
                className={cx("tnum whitespace-nowrap", p.basis === "deployed" ? "font-medium text-ink" : "text-ink-mute")}
                title={p.basis === "deployed" ? PRICE_TITLE : NOT_DEPLOYED_TITLE}
              >
                {price}
              </span>
            </span>
          )}
        </footer>
      )}
    </article>
  );
}
