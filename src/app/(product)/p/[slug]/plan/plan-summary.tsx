"use client";
/**
 * 35b Summary tab: one section per change group (title, subline, op pill,
 * Resource | Before | After rows that stack on phones), then the deployment
 * checks. Many groups (a first deploy creates everything) start collapsed
 * after the first, with one "Expand all".
 */
import Link from "next/link";
import { useState } from "react";
import { ChevronDown, CircleCheck, History, Layers, ShieldCheck } from "lucide-react";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { cx } from "@/lib/format";
import { money } from "@/lib/view/cost";
import {
  PLAN_OP_LABEL,
  PLAN_OP_TONE,
  planTally,
  type PlanCheck,
  type PlanCheckId,
  type PlanGroup,
} from "@/lib/view/plan-release-plan";
import { QUIET_LINK, TEXT_LINK } from "./plan-ui";

/** More groups than this start collapsed (all but the first). */
const OPEN_ALL_UP_TO = 3;

export interface PlanSummaryProps {
  envName: string;
  groups: PlanGroup[];
  checks: PlanCheck[];
  /** the `plan.resourceAddresses` stub resolved, so example addresses are on screen */
  addressesShown: boolean;
  addressStubId: string;
  addressLabel: string;
  backHref: string;
  manifestHref: (nodeId: string) => string;
}

export function PlanSummary({
  envName,
  groups,
  checks,
  addressesShown,
  addressStubId,
  addressLabel,
  backHref,
  manifestHref,
}: PlanSummaryProps) {
  const many = groups.length > OPEN_ALL_UP_TO;
  const [open, setOpen] = useState<Set<string>>(() => new Set(many ? groups.slice(0, 1).map((g) => g.key) : []));
  const isOpen = (key: string) => !many || open.has(key);
  const allOpen = groups.every((g) => isOpen(g.key));

  if (!groups.length)
    return (
      <div className="rounded-card border border-line bg-bg2">
        <EmptyState
          icon={<CircleCheck className="h-5 w-5" aria-hidden="true" />}
          title="No changes to plan"
          body={`Your draft matches what runs in ${envName}, so a deploy would change nothing.`}
          action={
            <Link href={backHref} className={QUIET_LINK}>
              Back to review
            </Link>
          }
        />
      </div>
    );

  return (
    <div className="flex min-w-0 flex-col gap-8">
      {many && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[14px] text-ink-mute">{planTally(groups)}</p>
          <div className="flex items-center gap-3">
            {addressesShown && <ExampleDataChip stubId={addressStubId} label={`Resource addresses: ${addressLabel}`} />}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setOpen(allOpen ? new Set() : new Set(groups.map((g) => g.key)))}
            >
              {allOpen ? "Collapse all" : "Expand all"}
            </Button>
          </div>
        </div>
      )}
      {!many && addressesShown && (
        <div className="-mb-4 flex justify-end">
          <ExampleDataChip stubId={addressStubId} label={`Resource addresses: ${addressLabel}`} />
        </div>
      )}

      <div className="flex flex-col gap-6">
        {groups.map((g) => (
          <GroupSection
            key={g.key}
            group={g}
            open={isOpen(g.key)}
            collapsible={many}
            onToggle={() =>
              setOpen((prev) => {
                const next = new Set(prev);
                if (next.has(g.key)) next.delete(g.key);
                else next.add(g.key);
                return next;
              })
            }
            manifestHref={g.manifestNodeId ? manifestHref(g.manifestNodeId) : undefined}
          />
        ))}
      </div>

      <ChecksSection checks={checks} />
    </div>
  );
}

function GroupSection({
  group: g,
  open,
  collapsible,
  onToggle,
  manifestHref,
}: {
  group: PlanGroup;
  open: boolean;
  collapsible: boolean;
  onToggle: () => void;
  manifestHref?: string;
}) {
  const bodyId = `plan-group-${g.key}`;
  const heading = (
    <span className="min-w-0">
      <span className="block text-[18px] font-semibold leading-6 text-ink [overflow-wrap:anywhere] sm:text-[20px] sm:leading-7">
        {g.title}
      </span>
      <span className="mt-0.5 block text-[14px] leading-5 text-ink-mute [overflow-wrap:anywhere]">{g.subtitle}</span>
    </span>
  );
  const cost = Math.abs(g.costDeltaUsd) >= 0.005 ? `${money(g.costDeltaUsd, { perMonth: true, sign: true })} est.` : null;
  return (
    <section aria-labelledby={`${bodyId}-h`} className="min-w-0">
      <div className="flex min-w-0 items-start justify-between gap-4">
        <h3 id={`${bodyId}-h`} className="min-w-0 flex-1">
          {collapsible ? (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={onToggle}
              className="-mx-1.5 flex w-[calc(100%+0.75rem)] min-w-0 items-start gap-2 rounded-ctl px-1.5 py-0.5 text-left hover:bg-inset"
            >
              <ChevronDown
                aria-hidden="true"
                className={cx("mt-1.5 h-4 w-4 shrink-0 text-ink-mute transition-transform", !open && "-rotate-90")}
              />
              {heading}
            </button>
          ) : (
            heading
          )}
        </h3>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <StatusBadge tone={PLAN_OP_TONE[g.op]} variant="pill">
            {PLAN_OP_LABEL[g.op]}
          </StatusBadge>
          {cost && <span className="text-[12.5px] font-medium text-ink-mute">{cost}</span>}
        </div>
      </div>

      {open && (
        <div id={bodyId} className="mt-4">
          <div role="table" aria-label={`${g.title}: before and after`} className="overflow-hidden rounded-card border border-line bg-bg2">
            <div role="rowgroup" className="hidden sm:block">
              <div role="row" className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)] gap-4 border-b border-line bg-inset px-5 py-3 text-[13px] font-medium text-ink-mute">
                <span role="columnheader">Resource</span>
                <span role="columnheader">Before</span>
                <span role="columnheader">After</span>
              </div>
            </div>
            <div role="rowgroup" className="[&>*+*]:border-t [&>*+*]:border-line">
              {g.rows.map((r) => (
                <div
                  key={r.key}
                  role="row"
                  className="grid grid-cols-1 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center sm:gap-4 sm:px-5 sm:py-4"
                >
                  <div role="cell" className="min-w-0 bg-inset px-4 py-3 sm:bg-transparent sm:p-0">
                    {r.resource && <div className="text-[15px] font-semibold text-ink [overflow-wrap:anywhere]">{r.resource}</div>}
                    {r.address && <div className="mt-1 font-mono text-[12.5px] text-ink-mute [overflow-wrap:anywhere]">{r.address}</div>}
                    {r.detail && (
                      <div className={cx("text-[13.5px] text-ink-mute [overflow-wrap:anywhere]", (r.resource || r.address) && "mt-0.5")}>
                        {r.detail}
                      </div>
                    )}
                  </div>
                  <div role="cell" className="flex min-w-0 justify-between gap-4 border-t border-line px-4 py-3 text-[14px] sm:block sm:border-0 sm:p-0">
                    <span className="text-ink-mute sm:hidden">Before</span>
                    <span className="min-w-0 text-right text-ink-mute [overflow-wrap:anywhere] sm:text-left">{r.before}</span>
                  </div>
                  <div role="cell" className="flex min-w-0 justify-between gap-4 border-t border-line px-4 py-3 text-[14px] sm:block sm:border-0 sm:p-0">
                    <span className="text-ink-mute sm:hidden">After</span>
                    <span className="min-w-0 text-right font-semibold text-ink [overflow-wrap:anywhere] sm:text-left">{r.after}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
          {manifestHref && (
            <div className="mt-2.5">
              <Link href={manifestHref} className={TEXT_LINK}>
                View in manifest
              </Link>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

const CHECK_ICON: Record<PlanCheckId, typeof History> = {
  downtime: History,
  destructive: Layers,
  permissions: ShieldCheck,
};

function ChecksSection({ checks }: { checks: PlanCheck[] }) {
  if (!checks.length) return null;
  return (
    <section aria-labelledby="plan-checks-h">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="plan-checks-h" className="text-[18px] font-semibold leading-6 text-ink sm:text-[20px]">
          Deployment checks
        </h2>
        <span className="text-[13px] text-ink-mute">Estimated from the plan</span>
      </div>
      <ul className="mt-4 flex flex-col gap-4">
        {checks.map((c) => {
          const Icon = CHECK_ICON[c.id];
          return (
            <li key={c.id} className="flex gap-3">
              <Icon aria-hidden="true" className="mt-0.5 h-[18px] w-[18px] shrink-0 text-ink-mute" strokeWidth={1.75} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[15px] font-semibold text-ink">{c.title}</h3>
                  {c.status === "attention" && (
                    <StatusBadge tone="warn" variant="pill">
                      Review
                    </StatusBadge>
                  )}
                  {c.status === "blocked" && (
                    <StatusBadge tone="err" variant="pill">
                      {c.id === "permissions" ? "View only" : "Would be refused"}
                    </StatusBadge>
                  )}
                </div>
                <p className="mt-0.5 text-[14px] leading-6 text-ink-mute">{c.sentence}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
