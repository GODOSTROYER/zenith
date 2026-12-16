"use client";
/**
 * Settings index (`/workspace`; workspace map "Settings tab — index", not drawn).
 *
 * One row per Settings destination, grouped as `SETTINGS_NAV` groups them, in
 * the row style of 42's right column. Everyone sees every row: a page a viewer
 * can't change says so itself.
 *
 * `/workspace?workspace=<id>` still switches the active workspace (copied
 * workspace links): POST /api/workspace/select once, then refresh the shell.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client/api";
import { useShell } from "@/components/shell/shell-context";
import { ErrorNote } from "@/components/screens/action-confirm";
import { PageHeader } from "@/components/screens/page-header";
import { PageLayout } from "@/components/flow/page-layout";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { IconTile } from "@/components/ui/icon-tile";
import { ListRow } from "@/components/ui/list-row";
import { SectionHeader } from "@/components/ui/section-header";
import { Skeleton } from "@/components/ui/skeleton";
import { roleLabel } from "@/lib/view/roles";
import { settingsGroups } from "./settings-rows";

function useWorkspaceSwitch(requestedWorkspaceId: string | undefined) {
  const { boot, refresh } = useShell();
  const [switchError, setSwitchError] = useState<unknown>();
  const [retry, setRetry] = useState(0);
  const attempted = useRef("");
  const currentId = boot?.workspace.id;
  const target = boot?.workspaces.find((workspace) => workspace.id === requestedWorkspaceId);
  const needsSwitch = !!requestedWorkspaceId && !!boot && requestedWorkspaceId !== currentId;
  const unavailable = needsSwitch && !target;

  useEffect(() => {
    if (!needsSwitch || unavailable || !requestedWorkspaceId) {
      attempted.current = "";
      setSwitchError(undefined);
      return;
    }
    const key = requestedWorkspaceId + ":" + retry;
    if (attempted.current === key) return;
    attempted.current = key;
    setSwitchError(undefined);
    void api("/api/workspace/select", { method: "POST", body: JSON.stringify({ workspaceId: requestedWorkspaceId }) })
      .then(() => refresh())
      .catch(setSwitchError);
  }, [requestedWorkspaceId, needsSwitch, unavailable, refresh, retry]);

  return { needsSwitch, unavailable, switchError, retry: () => setRetry((n) => n + 1) };
}

function InvitationsLine() {
  return (
    <p className="mt-10 text-[13.5px] text-ink-mute">
      Invited to another team?{" "}
      <Link href="/invite" className="font-medium text-signal-text hover:underline underline-offset-4">
        View your invitations
      </Link>
    </p>
  );
}

function RowsSkeleton() {
  return (
    <div role="status" aria-label="Loading settings" className="grid gap-x-12 lg:grid-cols-2">
      {[0, 1].map((col) => (
        <div key={col} className="space-y-3">
          <Skeleton height={24} width="40%" />
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="flex items-center gap-3.5 border-b border-line py-3.5">
              <Skeleton width={36} height={36} />
              <div className="flex-1 space-y-1.5">
                <Skeleton height={14} width="45%" />
                <Skeleton height={11} width="70%" />
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function SettingsIndex({ requestedWorkspaceId }: { requestedWorkspaceId?: string }) {
  const { boot, error: bootError, refresh } = useShell();
  const { needsSwitch, unavailable, switchError, retry } = useWorkspaceSwitch(requestedWorkspaceId);
  const groups = settingsGroups();
  const ready = boot && !needsSwitch && !bootError;
  const role = boot?.role;

  let content;
  if (unavailable) {
    content = (
      <Callout tone="warn" title="This workspace isn't available to your account">
        <p>
          A workspace link doesn&apos;t grant access. Ask the owner or an admin to invite the email you sign in with.
        </p>
      </Callout>
    );
  } else if (switchError) {
    content = (
      <div className="space-y-3">
        <ErrorNote error={switchError} />
        <Button variant="quiet" onClick={retry}>
          Retry selecting workspace
        </Button>
      </div>
    );
  } else if (needsSwitch) {
    content = (
      <div role="status" aria-label="Selecting workspace">
        <RowsSkeleton />
      </div>
    );
  } else if (bootError) {
    content = (
      <div className="space-y-3">
        <ErrorNote error={bootError} />
        <Button variant="quiet" onClick={refresh}>
          Retry loading workspace
        </Button>
      </div>
    );
  } else if (!boot) {
    content = <RowsSkeleton />;
  } else {
    content = (
      <div className="gap-x-12 lg:columns-2" data-testid="settings-index">
        {groups.map((group) => (
          <section key={group.id} aria-labelledby={"settings-" + group.id} className="mb-10 break-inside-avoid">
            <SectionHeader id={"settings-" + group.id} title={group.label} as="h2" className="pb-3" />
            <ul className="border-t border-line">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <ListRow
                    key={item.id}
                    as="li"
                    href={item.href}
                    leading={
                      <IconTile size={36}>
                        <Icon aria-hidden="true" />
                      </IconTile>
                    }
                    title={item.label}
                    subtitle={item.description}
                  />
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    );
  }

  return (
    <PageLayout width="document">
      <PageHeader
        title="Settings"
        meta={ready ? [boot.workspace.name, "Workspace settings"] : ["Workspace settings"]}
      />
      {ready && role && role !== "admin" && (
        <p className="-mt-4 mb-8 text-[14px] leading-6 text-ink-mute" data-testid="settings-role-note">
          You&apos;re a {roleLabel(role).toLowerCase()} in {boot.workspace.name}. You can open every page here;
          changing settings needs an owner or admin.
        </p>
      )}
      {content}
      <InvitationsLine />
    </PageLayout>
  );
}
