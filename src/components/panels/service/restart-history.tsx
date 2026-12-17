"use client";

import { Button } from "@/components/ui/button";
import { TimeAgo } from "@/components/ui/time-ago";
import { useJson } from "@/lib/client/api";
import type { AuditEvent } from "@/lib/domain/types";
import { recordedRestartHistory } from "@/lib/view/observed-operations";

/** Operator audit entries only; the simulator does not restart a process or see crash loops. */
export function RestartHistory({ projectId, environmentId, serviceId }: { projectId: string; environmentId?: string; serviceId: string }) {
  const query = environmentId && new URLSearchParams({ env: environmentId, action: "ops.restartService", result: "ok", limit: "100" });
  const audit = useJson<{ events: AuditEvent[]; nextCursor?: string }>(query ? `/api/projects/${encodeURIComponent(projectId)}/audit?${query}` : null);
  const rows = environmentId ? recordedRestartHistory(audit.data?.events ?? [], { projectId, environmentId }, serviceId) : [];
  return <details className="rounded-card border border-line px-3 py-2">
    <summary className="cursor-pointer text-sm font-medium">Restart history</summary>
    {audit.error ? <div className="space-y-2 pt-2"><p className="text-xs text-ink-mute">Restart audit history unavailable.</p>
      <Button size="sm" onClick={audit.refresh}>Try again</Button></div>
      : audit.loading ? <p className="pt-2 text-xs text-ink-mute">Loading restart audit history…</p>
      : rows.length ? <ul className="space-y-2 pt-2 text-xs text-ink-mute">
        {rows.map(row => <li key={row.id}><TimeAgo iso={row.at} /> · {row.by} · Simulated restart</li>)}
      </ul> : <p className="pt-2 text-xs text-ink-mute">{environmentId ? "No simulated restart recorded for this service in the loaded audit history." : "Select an environment to read its restart history."}</p>}
    {audit.data?.nextCursor && <p className="pt-2 text-xs text-ink-mute">Showing the most recent restart audit entries in this environment.</p>}
  </details>;
}
