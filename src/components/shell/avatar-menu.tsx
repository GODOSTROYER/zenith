"use client";
/**
 * The avatar at the right of every bar, and the menu it opens (D7, D11):
 * who is signed in and their role, the other workspaces (when the workspace
 * name is not in the bar), the avatar-menu destinations, recent activity (what
 * the old bell showed — an unread dot sits on the avatar), the full theme
 * choice (Light / Dark / AMOLED / System) and sign out.
 *
 * Demo mode has no user: the menu shows the local demo identity instead.
 */
import { useCallback, useState } from "react";
import Link from "next/link";
import { Bell, Check, LogOut, Plus } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { MenuItem, Popover } from "@/components/ui/popover";
import { ThemeMenuItems } from "@/components/ui/theme-toggle";
import { roleLabel } from "@/lib/view/roles";
import { cx } from "@/lib/format";
import { ActivityDrawer, useActivity } from "./activity";
import { AVATAR_MENU } from "./destinations";
import { useShell } from "./shell-context";
import { CreateWorkspaceDialog, useWorkspaceSelect } from "./workspace-switcher";

function SectionLabel({ children }: { children: string }) {
  return (
    <p role="none" className="px-3.5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-faint">
      {children}
    </p>
  );
}

const DIVIDER = <div role="none" className="my-1 border-t border-line" />;

export interface AvatarMenuProps {
  /** list the workspaces in the menu — when the bar does not show the workspace name */
  workspaces?: boolean;
  className?: string;
}

export function AvatarMenu({ workspaces = false, className }: AvatarMenuProps) {
  const { boot } = useShell();
  const { unseen, markSeen } = useActivity();
  const [open, setOpen] = useState(false);
  const [activity, setActivity] = useState(false);
  const [creating, setCreating] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const { select, error } = useWorkspaceSelect();

  if (!boot) return <span aria-hidden="true" className="h-[34px] w-[34px] shrink-0 animate-pulse rounded-full bg-inset" />;

  // Auth is on but nobody is signed in: the way in, not a menu.
  if (boot.auth.configured && !boot.user)
    return (
      <Link href="/login" className="inline-flex min-h-10 items-center px-2 text-[14px] font-medium text-ink hover:underline">
        Sign in
      </Link>
    );

  const demo = !boot.user;
  const name = boot.user?.name ?? "Demo user";
  const isOwner = Boolean(boot.user && boot.workspace?.ownerId === boot.user.id);
  const role = boot.role ? roleLabel(boot.role, isOwner) : undefined;
  const others = (boot.workspaces ?? []).filter((w) => w.id !== boot.workspace?.id);

  return (
    <>
      <Popover
        open={open}
        onClose={close}
        label={`Account menu, ${name}`}
        width={300}
        trigger={
          <button
            type="button"
            data-tour="avatar-menu"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={`Account menu: ${name}${role ? `, ${role}` : ""}${unseen ? `, ${unseen} new notification${unseen === 1 ? "" : "s"}` : ""}`}
            title={boot.user?.email ?? name}
            onClick={() => setOpen((o) => !o)}
            className={cx(
              "relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full outline-none",
              "focus-visible:ring-2 focus-visible:ring-focus [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11",
              className
            )}
          >
            <Avatar name={name} size="md" decorative className="ring-1 ring-line" />
            {unseen > 0 && (
              <span aria-hidden="true" className="absolute top-0.5 right-0.5 h-2.5 w-2.5 rounded-full border-2 border-bg1 bg-signal" />
            )}
          </button>
        }
      >
        <div role="none" className="flex items-center gap-3 border-b border-line px-3.5 pt-2.5 pb-3">
          <Avatar name={name} size="lg" decorative />
          <div className="min-w-0">
            <p className="truncate text-[14px] font-semibold text-ink">{name}</p>
            <p className="truncate text-[12px] text-ink-mute">
              {demo ? "Local demo — no sign-in" : boot.user?.email}
            </p>
            <p className="truncate text-[12px] text-ink-mute">
              {role ? `${role} in ${boot.workspace?.name ?? "this workspace"}` : "No role in this workspace yet"}
            </p>
          </div>
        </div>

        {workspaces && (others.length > 0 || boot.auth.configured) && (
          <>
            <SectionLabel>Workspaces</SectionLabel>
            <MenuItem icon={<Check className="h-4 w-4 text-signal-text" aria-hidden="true" />} hint={role} onClick={close}>
              {boot.workspace?.name}
            </MenuItem>
            {others.map((w) => (
              <MenuItem
                key={w.id}
                icon={<span className="block h-4 w-4" aria-hidden="true" />}
                hint={w.role ? roleLabel(w.role) : undefined}
                onClick={() => {
                  close();
                  void select(w.id);
                }}
              >
                {w.name}
              </MenuItem>
            ))}
            {boot.auth.configured && (
              <MenuItem
                icon={<Plus className="h-4 w-4" aria-hidden="true" />}
                onClick={() => {
                  close();
                  setCreating(true);
                }}
              >
                Create workspace…
              </MenuItem>
            )}
            {error && <p className="px-3.5 py-1 text-[12px] text-err">{error}</p>}
            {DIVIDER}
          </>
        )}

        {AVATAR_MENU.map((entry) => (
          <MenuItem
            key={entry.id}
            href={entry.href}
            onClick={close}
            icon={<entry.icon className="h-4 w-4" aria-hidden="true" />}
          >
            {entry.label}
          </MenuItem>
        ))}
        <MenuItem
          icon={<Bell className="h-4 w-4" aria-hidden="true" />}
          hint={unseen ? <span className="tnum rounded-full bg-signal px-1.5 text-[11px] font-semibold text-on-signal">{unseen}</span> : undefined}
          onClick={() => {
            close();
            markSeen();
            setActivity(true);
          }}
        >
          Recent activity
        </MenuItem>

        {DIVIDER}
        <SectionLabel>Theme</SectionLabel>
        <ThemeMenuItems onChosen={close} />

        {boot.user && (
          <>
            {DIVIDER}
            {/* A POST form, so signing out works with or without JavaScript. */}
            <form action="/auth/signout" method="post" role="none">
              <MenuItem type="submit" icon={<LogOut className="h-4 w-4" aria-hidden="true" />}>
                Sign out
              </MenuItem>
            </form>
          </>
        )}
      </Popover>
      <ActivityDrawer open={activity} onClose={() => setActivity(false)} />
      <CreateWorkspaceDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
