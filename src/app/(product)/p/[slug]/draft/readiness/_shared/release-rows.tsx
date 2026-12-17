"use client";
import { ArrowRight, ChevronDown, Layers, SquareTerminal } from "lucide-react";
import { ServiceMark } from "@/components/marks/service-mark";
import { fieldText, type ReleaseRow } from "@/lib/view/plan-release-readiness";

/**
 * Per-service release rows (49 state 2): mark, name, $/mo est., then
 * "New website → Node.js". Worker C draws 48's pending-change rows in its own
 * folder from the same `groupChangeItems`; both could share one `ServiceRow`.
 */
export function ReleaseRowList({ rows }: { rows: ReleaseRow[] }) {
  return (
    <ul className="border-t border-line">
      {rows.map((row) => (
        <li key={row.key} className="border-b border-line py-4">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center text-ink-mute" aria-hidden="true">
              {row.mark ? <ServiceMark kind={row.mark} size={20} /> : <Layers className="h-[18px] w-[18px]" strokeWidth={1.75} />}
            </span>
            <span className="min-w-0 flex-1 truncate text-[16px] font-medium text-ink">{row.name}</span>
            <span className="shrink-0 text-[15px] font-medium text-ink tabular-nums">{row.price}</span>
          </div>
          <div className="mt-1.5 grid grid-cols-1 gap-1 pl-8 text-[13.5px] sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-4">
            <span className="min-w-0 text-ink-mute [overflow-wrap:anywhere]">{row.what}</span>
            {row.target && (
              <span className="flex min-w-0 items-center gap-2 text-ink">
                <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-ink-mute" />
                <span className="truncate">{row.target}</span>
              </span>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** "Show technical details": every changeset item behind the rows, with field before → after. */
export function TechnicalDetails({ rows }: { rows: ReleaseRow[] }) {
  return (
    <details className="group border-b border-line">
      <summary className="flex cursor-pointer list-none items-center gap-3 py-4 text-[15px] font-semibold text-ink [&::-webkit-details-marker]:hidden">
        <SquareTerminal aria-hidden="true" className="h-[18px] w-[18px] text-ink-mute" strokeWidth={1.75} />
        <span className="flex-1">Show technical details</span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 text-ink-mute transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-4 pb-5">
        {rows.map((row) => (
          <section key={row.key} aria-label={row.name} className="rounded-card bg-inset px-4 py-3">
            <h3 className="text-[13px] font-semibold text-ink">{row.group.title}</h3>
            <ul className="mt-2 space-y-2">
              {row.group.items.map((item, i) => (
                <li key={`${item.nodeId}-${i}`} className="text-[13px] leading-5">
                  <p className="text-ink-mute [overflow-wrap:anywhere]">{item.explanation}</p>
                  {item.fields?.length ? (
                    <dl className="mt-1 space-y-0.5 font-mono text-[12px]">
                      {item.fields.map((f) => (
                        <div key={f.field} className="flex flex-wrap gap-x-2">
                          <dt className="text-ink-mute">{f.field}</dt>
                          <dd className="text-ink [overflow-wrap:anywhere]">
                            {fieldText(f.before, f.field)} → {fieldText(f.after, f.field)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </details>
  );
}
