"use client";

import { ArrowLeftRight, GitCompareArrows, Minus, Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SettingsDisclosure } from "@/components/ui/settings-disclosure";
import type { Service } from "@/lib/domain/types";
import { manifestScopeLabel, type ServiceConfigComparison } from "@/lib/view/service-config-comparison";
import type { ServiceNodeContext } from "./use-service-node";

type Compared = Extract<ServiceConfigComparison, { kind: "compared" }>;
type Row = Compared["changes"][number];
type Filter = "all" | Row["operation"];
const operations = ["added", "changed", "removed"] as const;
const operationLabel = { added: "Added", changed: "Changed", removed: "Removed" };
const operationIcon = { added: Plus, changed: ArrowLeftRight, removed: Minus };
const pageSize = 8;

function rowType(row: Row) {
  const label = (type: Row["before"]) => type === "secret-reference" ? "Secret reference" : type === "variable" ? "Variable" : "Type not confirmed";
  return row.before && row.after && row.before !== row.after ? `${label(row.before)} → ${label(row.after)}` : label(row.after ?? row.before);
}

function NamedChanges({ view }: { view: Compared }) {
  const [filter, setFilter] = useState<Filter>("all"), [page, setPage] = useState(0);
  const all = operations.flatMap(op => view.changes.filter(item => item.operation === op));
  const rows = filter === "all" ? all : all.filter(item => item.operation === filter);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize)), at = Math.min(page, pages - 1), start = at * pageSize;
  const total = view.added + view.changed + view.removed;
  return <SettingsDisclosure title={`Review ${total} ${total === 1 ? "change" : "changes"}`}>
    {all.length > pageSize && <label className="mb-2 flex min-h-8 flex-wrap items-center justify-between gap-x-3 text-xs text-ink-mute">
      Change type
      <select className="min-h-8 max-w-full rounded-ctl border border-control-line bg-inset px-2 py-1 text-xs text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        value={filter} onChange={e => { setFilter(e.target.value as Filter); setPage(0); }}>
        <option value="all">All changes</option>{operations.map(op => <option key={op} value={op}>{operationLabel[op]}</option>)}
      </select>
    </label>}
    {rows.length ? <ul aria-label="Changed manifest entries" className="divide-y divide-line border-y border-line">
      {rows.slice(start, start + pageSize).map(row => {
        const Icon = operationIcon[row.operation];
        return <li key={row.key} className="grid min-w-0 grid-cols-[5.2rem_minmax(0,1fr)] items-baseline gap-x-3 py-2">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ink"><Icon size={13} strokeWidth={1.7} aria-hidden="true"/>{operationLabel[row.operation]}</span>
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5"><code className="min-w-0 break-all text-[13px] font-medium text-ink">{row.key}</code><span className="text-xs text-ink-mute">{rowType(row)}</span></div>
        </li>;
      })}
    </ul> : <p className="py-2 text-xs text-ink-mute">No listed entries in this category.</p>}
    {pages > 1 && <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-mute">
      <span aria-live="polite">{start + 1}–{Math.min(start + pageSize, rows.length)} of {rows.length} listed</span>
      <div className="flex gap-1"><Button type="button" size="sm" variant="ghost" disabled={at === 0} disabledReason="This is the first page." onClick={() => setPage(at - 1)} aria-label="Previous changes">Previous</Button>
        <Button type="button" size="sm" variant="ghost" disabled={at + 1 >= pages} disabledReason="This is the last page." onClick={() => setPage(at + 1)} aria-label="Next changes">Next</Button></div>
    </div>}
    {view.omitted > 0 && <p className="mt-2 text-xs text-ink-mute">{view.omitted} additional {view.omitted === 1 ? "change is" : "changes are"} counted but not listed.</p>}
    <p className="mt-2 text-xs leading-relaxed text-ink-mute">Runtime values, connection bindings and stored secret versions aren’t compared.</p>
  </SettingsDisclosure>;
}

export function ConfigScope({ ctx, service }: {
  ctx: Pick<ServiceNodeContext, "project" | "env" | "configBaseline">;
  service: Pick<Service, "id" | "name">;
}) {
  const read = ctx.configBaseline, ownEnv = !!ctx.env && ctx.env.projectId === ctx.project.project.id;
  const view = ownEnv && !read?.accessUnavailable && read?.state === "ready" ? read.comparison : undefined;
  const scoped = ownEnv && !!view && view.kind !== "unknown-environment" && view.kind !== "unavailable";
  const number = view && (view.kind === "compared" || view.kind === "new-service") ? view.number : undefined;
  const total = view?.kind === "compared" ? view.added + view.changed + view.removed : undefined;
  const serviceLabel = scoped ? manifestScopeLabel(service.name, "Selected service") : undefined;
  const envLabel = scoped ? manifestScopeLabel(ctx.env?.name, "Selected environment") : undefined;
  const unavailable = !view || view.kind === "unavailable" || view.kind === "unknown-environment";
  const busy = read?.state === "loading" || read?.retrying;
  const stateLabel = !ownEnv || view?.kind === "unknown-environment" ? "No matching environment."
    : busy ? "Reading the recorded comparison…"
    : view?.kind === "no-revision" ? "No recorded revision to compare."
    : view?.kind === "new-service" ? "This service is absent from the recorded revision."
    : view?.kind === "compared" && total === 0 ? "No changes to recorded manifest entries."
    : view?.kind === "unavailable" && view.reason === "conflicting-entries" ? "Comparison unavailable: the manifest has conflicting entries."
    : view?.kind === "unavailable" && view.reason === "invalid-snapshot" ? "Comparison unavailable: the recorded manifest could not be read."
    : unavailable ? "Comparison unavailable." : undefined;
  const canRetry = ownEnv && !read?.accessUnavailable && read?.retry && (unavailable || read.retrying);
  return <section aria-label="Configuration scope" className="min-w-0 rounded-panel border border-line bg-bg2 px-4 pb-2 pt-4">
    <h3 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-ink"><GitCompareArrows size={16} aria-hidden="true" className="shrink-0 text-signal-text"/>Manifest comparison</h3>
    <p className="mt-1.5 break-words text-[13px] leading-relaxed text-ink-mute">
      {serviceLabel && <><span className="font-medium text-ink">{serviceLabel}</span> · </>}<span>Project draft</span>
      {envLabel && <>{number !== undefined ? " compared with " : " · selected environment: "}<span className="font-medium text-ink">{envLabel}{number !== undefined ? ` · revision ${number}` : ""}</span></>}
    </p>
    {view?.kind === "compared" && !!total && <div className="mt-4">
      <p className="text-xs text-ink-mute">Variables and secret references</p>
      <dl aria-label="Recorded manifest entry changes" className="my-2.5 grid grid-cols-3 divide-x divide-line">
        {operations.map(op => <div key={op} className="flex flex-col-reverse items-start px-3 first:pl-0">
          <dt className="mt-0.5 text-xs text-ink-mute">{operationLabel[op]}</dt><dd className="tnum text-[22px] font-medium leading-none tracking-tight text-ink">{view[op]}</dd>
        </div>)}
      </dl>
      <div className="[&>details>div]:pb-1"><NamedChanges key={`${service.id}/${ctx.env?.id}/${ctx.env?.deployedRevisionId}`} view={view}/></div>
    </div>}
    {stateLabel && <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
      <p role="status" className="text-[13px] text-ink">{stateLabel}</p>
      {canRetry && <Button type="button" size="sm" variant="link" disabled={!!busy} disabledReason="Reading the recorded comparison." onClick={() => { void read?.retry?.(); }}>Reload comparison</Button>}
    </div>}
    <p className="mb-1 mt-1.5 text-xs leading-relaxed text-ink-mute">Editing the draft does not deploy.</p>
  </section>;
}
