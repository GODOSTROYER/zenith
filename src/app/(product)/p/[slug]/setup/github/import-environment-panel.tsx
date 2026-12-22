import Link from "next/link";
import { ArrowUpRight, LockKeyhole } from "lucide-react";
import type { ImportEnvironmentProjection } from "@/lib/view/import-configuration";

type InspectionRow = ImportEnvironmentProjection["rows"][number];
const attention = new Set(["Conflicting sources", "Empty draft value", "Use a secret reference"]);
const FIRST_ROWS = 5;
const rank = (row: InspectionRow) => attention.has(row.status) ? 0 : row.status === "Not staged" ? 1 : row.status === "Not checked" ? 2 : 3;

function VariableRows({ rows }: { rows: InspectionRow[] }) {
  return <ul className="divide-y divide-line" aria-label="Detected environment names">
    {rows.map(row => <li key={row.name} className="min-w-0 py-2 first:pt-0">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <code className="min-w-0 text-[13px] font-medium leading-snug text-ink [overflow-wrap:anywhere]">{row.name}</code>
        <span aria-hidden="true" className="text-xs text-ink-mute">·</span>
        <span className={attention.has(row.status) ? "text-xs font-medium text-warn" : "text-xs text-ink-mute"}>{row.status}</span>
        {row.classification === "secret" && <span className="inline-flex items-center gap-1 text-xs leading-snug text-ink-mute">
          <LockKeyhole aria-hidden="true" size={12} strokeWidth={1.7} />Possibly sensitive
        </span>}
      </div>
    </li>)}
  </ul>;
}

/** Import preview is names-only: no values, reference IDs or credential inputs. */
export function ImportEnvironmentPanel({ projection, variablesHref, onRetry }: {
  projection: ImportEnvironmentProjection; variablesHref?: string; onRetry?: () => void;
}) {
  // The projection is scoped by the API; never display identifiers from other roots even if flagged.
  const otherApp = (projection.otherAppCount ?? 0) + projection.rows.filter(row => row.status === "Other app").length;
  const rows = projection.rows.filter(row => row.status !== "Other app" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(row.name))
    .slice().sort((a,b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const unresolved = rows.filter(row => row.status === "Not staged" || attention.has(row.status));
  const sensitive = (row: InspectionRow) => row.classification === "secret" || row.status === "Use a secret reference";
  const allSensitive = unresolved.length > 0 && unresolved.every(sensitive);
  const conflict = rows.some(row => row.status === "Conflicting sources");
  const editable = projection.state === "ready" && !!projection.serviceId && !!variablesHref && variablesHref.startsWith("/") && !variablesHref.startsWith("//");

  return <div className="min-w-0 border-l-2 border-line-strong pl-3.5">
    {projection.state === "checking" && <p role="status" className="mb-2 text-sm text-ink-mute">Comparing names with this draft…</p>}
    {projection.state === "unavailable" && <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <p role="status" className="text-sm text-ink">Draft comparison unavailable.</p>
      {onRetry && <button type="button" onClick={onRetry} className="min-h-8 rounded-sm text-xs font-medium text-ink underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">Retry comparison</button>}
    </div>}
    {rows.length > 0 ? <>
      <VariableRows rows={rows.slice(0,FIRST_ROWS)} />
      {rows.length > FIRST_ROWS && <details className="mb-2">
        <summary className="w-fit cursor-pointer rounded-sm py-2 text-xs font-medium text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">{rows.length - FIRST_ROWS} more {rows.length === FIRST_ROWS + 1 ? "name" : "names"}</summary>
        <VariableRows rows={rows.slice(FIRST_ROWS)} />
      </details>}
    </> : projection.state === "ready" && !otherApp && <p className="text-sm text-ink">No variable names detected in this app.</p>}
    {otherApp > 0 && <p className="mb-2 text-xs text-ink-mute">{otherApp} {otherApp === 1 ? "name belongs" : "names belong"} to another app and {otherApp === 1 ? "wasn't" : "weren't"} compared.</p>}
    {projection.state === "ready" && unresolved.length > 0 && <p className="mt-1 text-[13px] text-ink">
      {conflict ? "Choose one draft source for each conflicting name."
        : allSensitive ? (editable ? "If used, add a secret reference in Variables." : "If used, add a secret reference in Variables after staging the service.")
        : (editable ? "Update the names your app uses in Variables." : "Add the names your app uses in Variables after staging the service.")}
      {(!allSensitive || conflict) && unresolved.some(sensitive) && " Use secret references for sensitive values."}
    </p>}
    {editable && <Link href={variablesHref!} className="mt-1 inline-flex min-h-8 items-center gap-1 rounded-sm text-[13px] font-medium text-ink underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
      Open service variables<ArrowUpRight size={13} aria-hidden="true"/>
    </Link>}
    <p className="mt-2 text-xs leading-relaxed text-ink-mute">Detected names only. Live values aren’t checked.</p>
  </div>;
}
