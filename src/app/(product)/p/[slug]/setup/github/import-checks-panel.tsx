import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { ImportCheck } from "@/lib/view/import-checks";

const groups = [{ key: "draft", label: "Set in draft" }, { key: "verify", label: "Verify before deploy" }] as const;

/** Rows contain curated observations only; the import screen cannot verify a live service. */
export function ImportChecksPanel({ rows, stageable, hasFullPlan, draftState, serviceHref, retry, scope }: {
  rows: readonly ImportCheck[]; stageable: boolean; hasFullPlan: boolean;
  draftState: "new" | "existing" | "unknown"; serviceHref?: string; retry?: () => void; scope: string;
}) {
  const canOpenService = draftState === "existing" && serviceHref?.startsWith("/") && !serviceHref.startsWith("//");
  return <div className="min-w-0 border-l-2 border-line-strong pl-3.5">
    {draftState === "unknown" && <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
      <p role="status" className="text-xs text-ink-mute">Draft comparison unavailable. These checks may already be resolved.</p>
      {retry && <button type="button" onClick={retry} className="min-h-8 rounded-sm text-xs font-medium text-ink underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">Retry comparison</button>}
    </div>}
    {rows.length === 0 && draftState !== "unknown" && <p className="py-1 text-sm text-ink">No open setup checks detected.</p>}
    <div className={groups.every(g => rows.some(row => row.group === g.key)) ? "grid items-start gap-x-5 gap-y-2 md:grid-cols-2" : "min-w-0"}>
    {groups.map(group => {
      const items = rows.filter(row => row.group === group.key);
      if (!items.length) return null;
      return <div key={group.key} className="min-w-0">
        <div className="mb-1">
          <h4 className="text-xs font-semibold text-ink-mute">{group.label}</h4>

        </div>
        <ul className="divide-y divide-line" aria-label={group.label}>{items.map(item=><li key={item.id} className="min-w-0 py-1 first:pt-0">
          <span className="text-[13px] font-medium leading-snug text-ink [overflow-wrap:anywhere]">{item.title}</span>
          <span className="mt-0.5 block text-xs leading-snug text-ink-mute [overflow-wrap:anywhere]">{item.detail}</span>
        </li>)}</ul>
      </div>;
    })}
    </div>
    <div className="mt-1 flex flex-wrap items-start justify-between gap-x-2">
    {rows.length > 0 && draftState === "new" && <p className="mt-1 text-xs text-ink-mute">{stageable ? "Stage the web service to edit its settings." : "Service settings are available after staging."}</p>}
    {rows.length > 0 && canOpenService && <Link href={serviceHref!} className="mt-1 inline-flex min-h-8 items-center gap-1 rounded-sm text-xs font-medium text-ink underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
      Open service settings<ArrowUpRight size={12} aria-hidden="true"/>
    </Link>}
    <details className="mt-1 text-xs text-ink-mute">
      <summary className="w-fit cursor-pointer rounded-sm py-1 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">What this check covers</summary>
      <p className="mt-1 leading-relaxed [overflow-wrap:anywhere]">{scope ? `${scope}. ` : ""}Source inspection only. Credentials, capacity and deployment health are not verified.</p>
      {!hasFullPlan && stageable && <p className="mt-1">No full-stack plan; you can still stage this web service.</p>}
    </details>
    </div>
  </div>;
}
