"use client";
/**
 * "Deployment access" — Preview / Staging / Production with the derived word
 * and a switch (31 Invite teammates, 32 Manage access).
 *
 * Per-person environment access does not exist (PLAN D5, map open question 4):
 * each row is derived from the role and the environments' approval policy.
 * The switches stay live, but flipping one runs the `access.setEnvAccess` write
 * stub — it never moves as if something were saved; the shared notice says
 * "… Nothing was changed."
 */
import { useId } from "react";
import type { WorkspaceRole } from "@/lib/domain/roles";
import type { Environment, EnvironmentClass } from "@/lib/domain/types";
import { access } from "@/lib/stubs/access";
import { envClassAccess } from "@/lib/view/team-access-members";
import { useStubAction } from "@/components/screens/use-stub";
import { ToggleRow } from "@/components/ui/toggle-row";
import { cx } from "@/lib/format";

type EnvLike = Pick<Environment, "id" | "name" | "class" | "projectId"> & {
  policies: Pick<Environment["policies"], "approvalRequired">;
};

/** The honest sentence under the heading (the `access.envAccess` stub's label). */
export const DEPLOY_ACCESS_NOTE = access.envAccess.info.label;

export interface TeamDeployAccessProps {
  role: WorkspaceRole;
  environments: readonly EnvLike[];
  workspaceId: string;
  /** the member being managed; empty while inviting */
  memberId?: string;
  /** the project the toggles would apply to; empty when none exists */
  projectId?: string;
  /** set when the viewer may not ask for a change at all — the switches are then disabled with this reason */
  readOnlyReason?: string;
  className?: string;
}

export function TeamDeployAccess({
  role,
  environments,
  workspaceId,
  memberId = "",
  projectId = "",
  readOnlyReason,
  className,
}: TeamDeployAccessProps) {
  const titleId = useId();
  const setEnvAccess = useStubAction(access.setEnvAccess);
  const rows = envClassAccess(role, environments);

  const request = (envClass: EnvironmentClass, on: boolean) => {
    const mode = on ? "deploy" : role === "viewer" ? "view" : "approval";
    void setEnvAccess.run({ workspaceId, memberId, projectId, envClass, mode });
  };

  return (
    <section aria-labelledby={titleId} className={cx("min-w-0", className)}>
      <h3 id={titleId} className="text-[15px] font-semibold text-ink">
        Deployment access
      </h3>
      <p className="mt-0.5 text-[13px] leading-5 text-ink-mute">{DEPLOY_ACCESS_NOTE}.</p>
      <div className="mt-2 border-b border-line">
        {rows.map((row) => (
          <ToggleRow
            key={row.envClass}
            divider
            title={row.label}
            stateLabel={<span className="text-[14px] text-ink">{row.access}</span>}
            checked={row.access === "Can deploy" || row.access === "Can approve"}
            onChange={(on) => request(row.envClass, on)}
            disabled={Boolean(readOnlyReason) || setEnvAccess.pending}
            disabledReason={readOnlyReason ?? "Checking…"}
            className="min-h-12 [&_label]:text-[15px] [&_label]:font-normal"
          />
        ))}
      </div>
    </section>
  );
}
