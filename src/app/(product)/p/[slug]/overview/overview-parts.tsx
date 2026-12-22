"use client";
/**
 * 07 Overview — the presentational pieces. Everything here takes plain props
 * (no project hooks), so the screen's states are testable on their own; the
 * data wiring is `overview-screen.tsx`.
 */
import { addressStateLabel } from "@/lib/view/serving-address";
import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight, Check, ChevronRight, CircleCheck, CircleDashed, CircleX, Loader2, Rocket } from "lucide-react";
import { cx } from "@/lib/format";
import { StatTile, StatTileGroup } from "@/components/ui/stat-tile";
import { Sparkline } from "@/components/ui/sparkline";
import { Skeleton } from "@/components/ui/skeleton";
import { TimeAgo } from "@/components/ui/time-ago";
import { EmptyState } from "@/components/ui/empty-state";
import { ServiceMark } from "@/components/marks/service-mark";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { SimulatedChip } from "@/components/screens/badges";
import type { DeployPhase } from "@/lib/view/deploy-phases";
import type { OverviewRow } from "@/lib/view/project-views-overview";
import type { ServiceStatusView } from "@/lib/view/service-status";
import type { OverviewHealthRead } from "@/lib/view/overview-health-read";

/* ------------------------------- stat strip ------------------------------- */

export interface OverviewTile {
  key: string;
  /** "API requests / s" */
  label: string;
  /** "API req/s" */
  phoneLabel: string;
  /** formatted: "1,800", "1.8 s", "94%" */
  value: string;
  /** last-hour series for the sparkline; empty while loading */
  points: number[];
  /** text alternative for the sparkline: "last hour, 1,640 to 1,800" */
  trend?: string;
}

export function OverviewStatStrip({
  tiles,
  stubId,
  sourceNote,
  loading = false,
}: {
  tiles: OverviewTile[];
  stubId?: string;
  sourceNote?: string;
  loading?: boolean;
}) {
  const value = (t: OverviewTile) => (loading ? <Skeleton width="4.5rem" height={28} /> : t.value);
  return (
    <section aria-labelledby="overview-metrics" className="border-y border-line">
      <div className="flex items-center justify-between gap-3 pt-3">
        <h2 id="overview-metrics" className="sr-only">
          Primary service metrics
        </h2>
        <span aria-hidden="true" />
        {stubId && <ExampleDataChip stubId={stubId} />}
        {sourceNote && <span className="text-[13px] text-ink-mute">{sourceNote}</span>}
      </div>
      {/* desktop and tablet: tiles with sparklines */}
      <StatTileGroup columns={3} className="max-sm:hidden pb-1">
        {tiles.map((t) => (
          <StatTile
            key={t.key}
            label={
              <>
                {t.label}
                {t.trend && <span className="sr-only">, {t.trend}</span>}
              </>
            }
            value={value(t)}
            sparkline={
              t.points.length > 1 ? (
                <Sparkline points={t.points} width={140} height={40} className="h-10 w-full" label={t.trend ?? t.label} />
              ) : undefined
            }
            className="!px-0 sm:[&:not(:first-child)]:!pl-6 sm:!pr-6"
          />
        ))}
      </StatTileGroup>
      {/* phone: three compact columns, no sparklines */}
      <dl className="grid grid-cols-3 divide-x divide-line py-3 sm:hidden">
        {tiles.map((t) => (
          <div key={t.key} className="min-w-0 px-3 first:pl-0">
            <dt className="truncate text-[12.5px] text-ink-mute">{t.phoneLabel}</dt>
            <dd className="mt-1.5 truncate text-[18px] font-semibold leading-6 tabular-nums text-ink">
              {value(t)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/* ----------------------------- services table ----------------------------- */

export interface OverviewServicesTableProps {
  rows: OverviewRow[];
  /** Historical compatibility only; a colored global status is not runtime evidence. */
  statuses?: Record<string, ServiceStatusView>;
  healthRead?: OverviewHealthRead;
  /** row → its service panel on the canvas */
  rowHref: (id: string) => string;
  /** true when the status words come from simulated health */
  simulated?: boolean;
  /** true when costs are known (the environment has pricing) */
  priced: boolean;
}

function OverviewRuntimeCell({read,id,service}:{read?:OverviewHealthRead;id:string;service:boolean}){
  if(!service)return <span className="text-ink-mute">Not measured</span>;
  if(read?.state==="loading")return <span className="text-ink-mute">Checking health…</span>;
  if(read?.state==="unavailable")return <span className="text-ink-mute">Health unavailable</span>;
  const s=read?.state==="simulated"&&Object.hasOwn(read.samples,id)?read.samples[id]:undefined;
  if(!s)return <span className="text-ink-mute">No health reading</span>;
  // Counts are the simulator's result, never reported as a real deployment that is Online.
  return <span className={s.state==="degraded"||s.ready<s.desired?"text-warn":"text-ink"}>{s.state==="degraded"?"Degraded · ":""}{s.ready}/{s.desired} ready</span>;
}
const sampleTime=new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
export function OverviewServicesTable({ rows, rowHref, healthRead, priced }: OverviewServicesTableProps) {
  const simulation=healthRead?.state==="simulated"&&Number.isFinite(Date.parse(healthRead.generatedAt))?healthRead:undefined;
  const displayRead=healthRead?.state==="simulated"&&!simulation?{state:"unavailable" as const}:healthRead;
  return (
    <section aria-labelledby="overview-services" className="min-w-0">
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id="overview-services" className="text-[20px] font-semibold leading-7 tracking-[-0.01em] text-ink">
          Services
        </h2>
        {simulation && <div id="overview-health-source" className="flex flex-wrap items-center gap-2 text-xs text-ink-mute">
          <SimulatedChip title="Local Sandbox simulation, not a live measurement."/>
          <span>Local Sandbox · <time dateTime={simulation.generatedAt}>{sampleTime.format(new Date(simulation.generatedAt))} UTC</time></span>
        </div>}
      </div>
      <table aria-labelledby="overview-services" aria-describedby={simulation ? "overview-health-source" : undefined} className="w-full table-fixed border-collapse text-left text-[14px]">
        <thead>
          <tr className="border-b border-line text-[13px] text-ink-mute">
            <th scope="col" className="py-2.5 pr-3 font-medium">
              Service
            </th>
            <th scope="col" className="w-[104px] py-2.5 pr-3 font-medium sm:w-[19%]">
              Runtime health
            </th>
            <th scope="col" className="hidden w-[18%] py-2.5 pr-3 font-medium sm:table-cell">
              Desired instances
            </th>
            <th scope="col" className="w-[88px] py-2.5 pr-2 text-right font-medium sm:w-[20%] sm:text-left">
              <span className="sm:hidden">Cost (est.)</span>
              <span className="max-sm:hidden">Monthly cost (est.)</span>
            </th>
            <th scope="col" className="w-7 py-2.5">
              <span className="sr-only">Open</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const href = rowHref(r.id);
            return (
              <tr key={r.id} className="group relative border-b border-line hover:bg-inset">
                <td className="py-3 pr-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <ServiceMark kind={r.mark} size={24} />
                    <div className="min-w-0">
                      {/* the name is the row's link; its ::after covers the whole row */}
                      <Link
                        href={href}
                        className="block min-h-6 truncate rounded-sm font-medium text-ink underline decoration-line-strong underline-offset-4 after:absolute after:inset-0 after:content-[''] hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus focus-visible:after:rounded-ctl focus-visible:after:ring-2 focus-visible:after:ring-signal"
                      >
                        {r.name}
                      </Link>
                      <span className="block truncate text-[13px] text-ink-mute sm:hidden">{r.role}</span>
                      <span
                        className={cx(
                          "hidden truncate text-[13px] text-ink-mute sm:block",
                          r.address && r.address.text.length > 0 && "font-mono text-[12.5px]"
                        )}
                        title={r.address?.addressState ? addressStateLabel[r.address.addressState] : r.address?.simulated ? "Address invented by the simulated provider" : undefined}
                      >
                        {r.address?.text ?? r.role}
                      </span>
                    </div>
                  </div>
                </td>
                <td className="py-3 pr-3">
                  <OverviewRuntimeCell read={displayRead} id={r.id} service={r.nodeType==="service"}/>
                </td>
                <td className="hidden py-3 pr-3 tabular-nums text-ink sm:table-cell">
                  {r.nodeType==="service" && r.instances!==null && Number.isSafeInteger(r.instances) && r.instances>=0 ? r.instances : <span><span aria-hidden="true">—</span><span className="sr-only">Not applicable</span></span>}
                </td>
                <td className="py-3 pr-2 text-right tabular-nums text-ink sm:text-left">
                  {priced ? r.costUsd===undefined ? <span className="text-ink-mute">No estimate</span> : r.costLabel : <span><span aria-hidden="true">—</span><span className="sr-only">No estimate</span></span>}
                </td>
                <td className="py-3 text-right">
                  <ChevronRight aria-hidden="true" className="ml-auto h-4 w-4 text-ink-mute group-hover:text-ink" />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!priced && (
        <p className="mt-3 text-[13px] text-ink-mute">No cost estimate for this environment yet.</p>
      )}
    </section>
  );
}

/* --------------------------- latest deployment ---------------------------- */

function PhaseIcon({ state }: { state: DeployPhase["state"] }) {
  const cls = "h-4 w-4 shrink-0";
  switch (state) {
    case "done":
      return <Check aria-hidden="true" className={cx(cls, "text-ok")} />;
    case "failed":
      return <CircleX aria-hidden="true" className={cx(cls, "text-err")} />;
    case "active":
      return <Loader2 aria-hidden="true" className={cx(cls, "animate-spin text-signal-text motion-reduce:animate-none")} />;
    default:
      return <CircleDashed aria-hidden="true" className={cx(cls, "text-ink-faint")} />;
  }
}

export interface LatestDeploymentCardProps {
  href: string;
  revisionNumber: number | undefined;
  message: string | undefined;
  createdAt: string;
  phases: DeployPhase[];
  tone: "ok" | "warn" | "err" | "idle" | "running";
  /** "Live", "Deployment stopped"… — read out with the card */
  outcome: string;
}

export function LatestDeploymentCard({ href, revisionNumber, message, createdAt, phases, tone, outcome }: LatestDeploymentCardProps) {
  const Icon = tone === "err" ? CircleX : tone === "ok" ? CircleCheck : Rocket;
  const iconTone = tone === "err" ? "text-err" : tone === "ok" ? "text-ok" : tone === "warn" ? "text-warn" : "text-ink-mute";
  return (
    <section aria-labelledby="overview-latest-deployment">
      <Link
        href={href}
        className="group block rounded-card border border-line bg-bg2 p-5 transition-colors duration-[var(--dur-fast)] hover:bg-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
      >
        <div className="flex items-center gap-2.5">
          <Icon aria-hidden="true" className={cx("h-[18px] w-[18px] shrink-0", iconTone)} />
          <h2 id="overview-latest-deployment" className="flex-1 text-[16px] font-semibold text-ink">
            Latest deployment
            <span className="sr-only">: {outcome}</span>
          </h2>
          <ChevronRight aria-hidden="true" className="h-4 w-4 text-ink-mute group-hover:text-ink" />
        </div>
        <div className="mt-5 flex items-baseline justify-between gap-3">
          <span className="text-[18px] font-semibold text-ink">
            {revisionNumber !== undefined ? `Revision ${revisionNumber}` : "Revision"}
          </span>
          <TimeAgo iso={createdAt} className="text-[13px] text-ink-mute" />
        </div>
        {message && <p className="mt-2 line-clamp-2 text-[14px] text-ink-mute">{message}</p>}
        {tone !== "ok" && <p className="mt-2 text-[13px] font-medium text-ink">{outcome}</p>}
        <ol className="mt-5 grid grid-cols-3 gap-2 border-t border-line pt-4 text-[13.5px]">
          {phases.map((p) => (
            <li key={p.key} className="flex items-center gap-1.5 text-ink">
              <PhaseIcon state={p.state} />
              <span>{p.label}</span>
              <span className="sr-only">: {p.stateLabel}</span>
            </li>
          ))}
        </ol>
      </Link>
    </section>
  );
}

/* --------------------------------- notice --------------------------------- */

export function NoticeCard({
  title,
  body,
  href,
  linkLabel,
  simulated,
}: {
  title: string;
  body: string;
  href: string;
  linkLabel: string;
  simulated: boolean;
}) {
  return (
    <section aria-labelledby="overview-notice" className="rounded-card bg-inset p-5">
      <div className="flex items-start justify-between gap-3">
        <h2 id="overview-notice" className="text-[14.5px] font-semibold text-ink">
          {title}
        </h2>
        {simulated && <SimulatedChip title="This alert evaluated simulated or estimated data." />}
      </div>
      <p className="mt-1.5 break-words text-[13px] text-ink-mute">{body}</p>
      <Link
        href={href}
        className="mt-4 inline-flex items-center gap-1.5 rounded-ctl text-[13.5px] font-semibold text-signal-text underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
      >
        {linkLabel}
        <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
      </Link>
    </section>
  );
}

/* --------------------------------- states --------------------------------- */

export function OverviewNotDeployed({
  envName,
  deploysHref,
  canvasHref,
}: {
  envName: string;
  deploysHref: string;
  canvasHref: string;
}) {
  return (
    <div className="rounded-card border border-line">
      <EmptyState
        icon={<Rocket className="h-5 w-5" />}
        title={`No release recorded in ${envName}`}
        body="A recorded deployment will show the services configured for that revision."
        action={<QuietLink href={deploysHref}>Go to Deploys</QuietLink>}
        secondaryAction={
          <Link href={canvasHref} className="px-2 text-[14px] font-semibold text-signal-text underline-offset-4 hover:underline">
            Open the canvas
          </Link>
        }
      />
    </div>
  );
}

export function OverviewSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading overview" className="space-y-10">
      <div className="grid grid-cols-3 gap-6 border-y border-line py-5">
        {[0, 1, 2].map((i) => (
          <div key={i} className="space-y-3">
            <Skeleton width="60%" />
            <Skeleton width="40%" height={28} />
          </div>
        ))}
      </div>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_372px]">
        <div className="space-y-3">
          <Skeleton width="8rem" height={24} />
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} height={48} />
          ))}
        </div>
        <Skeleton height={200} />
      </div>
    </div>
  );
}

/** A `Link` that looks like a quiet `Button` (Team access, Go to Deploys). */
export function QuietLink({
  href,
  children,
  icon,
  className,
}: {
  href: string;
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cx(
        "inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-ctl border border-control-line bg-bg2 px-4 text-[14px] font-medium text-ink",
        "transition-colors duration-[var(--dur-fast)] hover:border-line-strong hover:bg-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal",
        className
      )}
    >
      {icon}
      {children}
    </Link>
  );
}
