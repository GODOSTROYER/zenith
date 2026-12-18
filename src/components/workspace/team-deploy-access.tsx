"use client";

import { useId } from "react";
import type { WorkspaceRole } from "@/lib/domain/roles";
import type { Environment } from "@/lib/domain/types";
import { DEPLOY_ACCESS_POLICY } from "@/lib/domain/workspace-access-scope";
import { envClassAccess } from "@/lib/view/team-access-members";

type EnvLike = Pick<Environment, "id" | "name" | "class" | "projectId"> & {
  policies: Pick<Environment["policies"], "approvalRequired">;
};

/** Read-only. There is no per-person deploy override to edit or preview as a write. */
export function TeamDeployAccess({
  role,
  environments,
}: {
  role: WorkspaceRole;
  environments: readonly EnvLike[];
}) {
  const titleId = useId();
  const classes = new Set(environments.map(({ class: envClass }) => envClass));
  const rows = envClassAccess(role, environments).filter(({ envClass }) => classes.has(envClass));
  return (
    <section aria-labelledby={titleId} className="min-w-0">
      <h3 id={titleId} className="text-[15px] font-semibold text-ink">Deployment access</h3>
      <p className="mt-0.5 text-[13px] leading-5 text-ink-mute">{DEPLOY_ACCESS_POLICY}</p>
      {rows.length ? (
        <dl className="mt-2 divide-y divide-line border-b border-line">
          {rows.map(({ envClass, label, access }) => (
            <div key={envClass} className="flex min-h-12 items-center justify-between gap-3 py-2 text-sm">
              <dt className="font-medium text-ink">{label}</dt>
              <dd className="text-ink-mute">{access}</dd>
            </div>
          ))}
        </dl>
      ) : <p className="mt-2 text-sm text-ink-mute">No environments in this workspace yet.</p>}
    </section>
  );
}
