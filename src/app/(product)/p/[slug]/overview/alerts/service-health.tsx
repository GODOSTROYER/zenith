"use client";
/**
 * "Service health" (27): every service and resource of the running revision
 * with its REAL status (simulated health, PLAN D6 words) and example CPU and
 * memory figures from the metrics stub — one example-data chip for those two
 * columns, one "simulated" chip for the status words.
 */
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { ServiceMark, type ServiceMarkKind } from "@/components/marks";
import { StatusBadge } from "@/components/ui/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { PHONE_TOOLTIP_END } from "./phone-tooltip";
import { SimulatedChip } from "@/components/screens/badges";
import { useStubRead } from "@/components/screens/use-stub";
import { metrics } from "@/lib/stubs/metrics";
import type { NodeRef } from "@/lib/stubs/shared";
import type { ServiceStatusView } from "@/lib/view/service-status";
import { formatMetric, healthySummary } from "@/lib/view/project-views-model";
import { cpuBarWidth, cpuHot } from "@/lib/view/project-views-alerts";
import { cx } from "@/lib/format";

export interface HealthRow {
  id: string;
  name: string;
  mark: ServiceMarkKind;
  status: ServiceStatusView;
  href: string;
}

export interface ServiceHealthProps {
  rows: HealthRow[];
  envId: string;
  now: string;
  loading: boolean;
  /** health status words come from the log simulator */
  simulated: boolean;
  /** a sentence and a next step when nothing runs */
  empty?: React.ReactNode;
}

export function ServiceHealth({ rows, envId, now, loading, simulated, empty }: ServiceHealthProps) {
  const nodes: NodeRef[] = rows.map((r) => ({ id: r.id, name: r.name }));
  const usage = useStubRead(metrics.currentAll, envId, { nodes, now });
  const { healthy, total } = healthySummary(rows.map((r) => r.status));

  return (
    <section aria-labelledby="service-health-title" className="mt-10 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="service-health-title" className="text-[17px] font-semibold text-ink">
          Service health
        </h2>
        {rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-mute max-sm:grow max-sm:justify-end">
            <span>
              {total ? `${healthy} of ${total} checked healthy` : "Health unavailable"}
            </span>
            {simulated && total > 0 && <SimulatedChip title="Status words come from Zenith's log simulator, not from the running services." />}
            <ExampleDataChip stubId="metrics.currentAll" className={PHONE_TOOLTIP_END} />
          </div>
        )}
      </div>

      {loading ? (
        <div className="mt-4 space-y-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={40} />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="mt-4 rounded-card border border-line px-5 py-4 text-[14px] leading-6 text-ink-mute">{empty}</div>
      ) : (
        <table className="mt-3 w-full table-fixed border-collapse text-left text-[14px]">
          <caption className="sr-only">
            Status, CPU and memory of every service. CPU and memory are example figures.
          </caption>
          <thead>
            <tr className="border-b border-line text-[13px] text-ink-mute">
              <th scope="col" className="w-[40%] py-2.5 pr-3 font-normal sm:w-[33%]">
                Service
              </th>
              <th scope="col" className="w-[32%] py-2.5 pr-3 font-normal sm:w-[24%]">
                Status
              </th>
              <th scope="col" className="py-2.5 pr-3 font-normal sm:w-[21%]">
                CPU
              </th>
              <th scope="col" className="hidden py-2.5 pr-3 font-normal sm:table-cell">
                Memory
              </th>
              <th scope="col" className="w-8 py-2.5">
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const m = usage.data?.[row.id];
              return (
                <tr key={row.id} className="border-b border-line hover:bg-inset">
                  <td className="py-3.5 pr-3">
                    <Link
                      href={row.href}
                      className="flex min-w-0 items-center gap-3 font-medium text-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal"
                    >
                      <ServiceMark kind={row.mark} size={20} />
                      <span className="truncate">{row.name}</span>
                    </Link>
                  </td>
                  <td className="py-3.5 pr-3">
                    <StatusBadge tone={row.status.tone}>{row.status.label}</StatusBadge>
                  </td>
                  <td className="py-3.5 pr-3">
                    {m ? (
                      <span className="flex items-center gap-3">
                        <span aria-hidden="true" className="hidden h-1.5 w-[72px] shrink-0 overflow-hidden rounded-full bg-inset sm:block">
                          <span
                            className={cx("block h-full rounded-full", cpuHot(m.cpuPct) ? "bg-warn" : "bg-ink-faint")}
                            style={{ width: `${cpuBarWidth(m.cpuPct)}%` }}
                          />
                        </span>
                        <span className="font-medium tabular-nums text-ink">{formatMetric("cpu", m.cpuPct)}</span>
                      </span>
                    ) : (
                      <Skeleton width="4rem" />
                    )}
                  </td>
                  <td className="hidden py-3.5 pr-3 tabular-nums text-ink-mute sm:table-cell">
                    {m ? formatMetric("memory", m.memoryMiB) : <Skeleton width="3rem" />}
                  </td>
                  <td className="py-3.5 text-right align-middle">
                    <Link href={row.href} tabIndex={-1} aria-hidden="true" className="inline-flex align-middle text-ink-mute">
                      <ChevronRight className="h-4 w-4" />
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
