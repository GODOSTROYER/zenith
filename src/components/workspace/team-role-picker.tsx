"use client";
/**
 * "Role" — Viewer / Developer / Admin as a tinted segmented control with the
 * role's sentence under it (31 Invite teammates, 32 Manage access, Share).
 * Roles are workspace-wide (PLAN D5); the sentence is made true for this
 * workspace's production policy by `roleDescription`.
 */
import { useId } from "react";
import type { WorkspaceRole } from "@/lib/domain/roles";
import type { Environment } from "@/lib/domain/types";
import { ASSIGNABLE_ROLES } from "@/lib/view/roles";
import { roleDescription } from "@/lib/view/team-access-members";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { cx } from "@/lib/format";

type EnvLike = Pick<Environment, "id" | "name" | "class" | "projectId"> & {
  policies: Pick<Environment["policies"], "approvalRequired">;
};

export interface TeamRolePickerProps {
  value: WorkspaceRole;
  onChange: (role: WorkspaceRole) => void;
  environments: readonly EnvLike[];
  /** false hides nothing: Admin stays visible, disabled with `adminReason` */
  canGrantAdmin: boolean;
  adminReason?: string;
  /** read-only: only the current role stays selectable, the others explain why */
  readOnlyReason?: string;
  label?: string;
  className?: string;
}

export function TeamRolePicker({
  value,
  onChange,
  environments,
  canGrantAdmin,
  adminReason = "Only the workspace owner can make someone an admin.",
  readOnlyReason,
  label = "Role",
  className,
}: TeamRolePickerProps) {
  const labelId = useId();
  const options = ASSIGNABLE_ROLES.map(({ role, label: text }) => {
    const locked = readOnlyReason ? role !== value : role === "admin" && !canGrantAdmin && value !== "admin";
    return {
      value: role,
      label: text,
      disabled: locked,
      disabledReason: readOnlyReason ?? adminReason,
    };
  });
  return (
    <div className={cx("min-w-0", className)}>
      <h3 id={labelId} className="mb-2.5 text-[15px] font-semibold text-ink">
        {label}
      </h3>
      <SegmentedControl
        label={label}
        appearance="tinted"
        block
        options={options}
        value={value}
        onChange={(next) => {
          if (!readOnlyReason && next !== value) onChange(next);
        }}
        className="[&>button]:h-10"
      />
      <p className="mt-2 text-[14px] leading-5 text-ink-mute">{roleDescription(value, environments)}</p>
    </div>
  );
}
