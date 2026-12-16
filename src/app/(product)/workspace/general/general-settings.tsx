"use client";
/**
 * Settings → General (`/workspace/general`; workspace map "Settings tab — index",
 * row General). Everything here is real:
 *
 * - Workspace name — the `workspace.rename` action, plan first (admins).
 * - Owner — from `GET /api/workspace/sharing`; the owner can transfer
 *   ownership, everyone else can leave (`/api/workspace/ownership`, `/leave`),
 *   with the same confirmations as `workspace-sharing.tsx`.
 * - Your workspaces — `boot.workspaces`; switching selects the workspace.
 * - Workspace API keys — every member's keys, for admins.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2 } from "lucide-react";
import { api } from "@/lib/client/api";
import type { Member } from "@/lib/domain/types";
import { roleLabel } from "@/lib/view/roles";
import { leaveWorkspace, transferOwnership, useWorkspaceSharing } from "@/lib/client/team-access-sharing";
import { useShell, type Bootstrap } from "@/components/shell/shell-context";
import { ActionConfirm, ErrorNote } from "@/components/screens/action-confirm";
import { MemberIdentity } from "@/components/screens/member-identity";
import { PageHeader } from "@/components/screens/page-header";
import { PageLayout } from "@/components/flow/page-layout";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { IconTile } from "@/components/ui/icon-tile";
import { Input } from "@/components/ui/input";
import { ListRow } from "@/components/ui/list-row";
import { SectionHeader } from "@/components/ui/section-header";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { WorkspaceKeysCard } from "./workspace-api-keys";

/** Why a proposed name can't be submitted (mirrors the action's own limits), or undefined. */
export function renameBlockedReason(current: string, next: string): string | undefined {
  const name = next.trim();
  if (name === current) return "Type a new name first.";
  if (name.length < 2) return "A workspace name needs at least 2 characters.";
  if (name.length > 60) return "Keep the workspace name under 60 characters.";
  return undefined;
}

/** Members the owner may hand ownership to: anyone else with a real email. */
export function transferCandidates(members: readonly Member[], ownerId: string | undefined, selfId: string | undefined): Member[] {
  return members.filter(
    (m) =>
      m.id !== ownerId &&
      m.id !== selfId &&
      !!m.email &&
      !["you@local", "you@kepler.dev"].includes(m.email.toLowerCase())
  );
}

function Section({ id, title, description, action, children }: {
  id: string;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="border-t border-line pt-6 pb-10">
      <SectionHeader id={id} as="h2" title={title} description={description} action={action} className="mb-5" />
      {children}
    </section>
  );
}

export function GeneralSettings() {
  const { boot, error, refresh } = useShell();
  return (
    <PageLayout width="document">
      <PageHeader
        back={{ href: "/workspace", label: "Settings" }}
        title="General"
        meta={boot ? [boot.workspace.name, boot.role ? "You're " + roleLabel(boot.role).toLowerCase() : null] : undefined}
      />
      {boot ? (
        <GeneralContent key={boot.workspace.id} boot={boot} refresh={refresh} />
      ) : error ? (
        <div className="space-y-3">
          <ErrorNote error={error} />
          <Button variant="quiet" onClick={refresh}>
            Retry loading workspace
          </Button>
        </div>
      ) : (
        <div role="status" aria-label="Loading workspace settings" className="space-y-4">
          <Skeleton height={24} width="30%" />
          <Skeleton height={44} width="60%" />
          <Skeleton height={24} width="30%" />
          <Skeleton height={60} width="60%" />
        </div>
      )}
    </PageLayout>
  );
}

function GeneralContent({ boot, refresh }: { boot: Bootstrap; refresh: () => void }) {
  const admin = boot.role === "admin";
  return (
    <div className="max-w-[760px]">
      <NameSection boot={boot} admin={admin} />
      <OwnerSection boot={boot} refresh={refresh} />
      <WorkspacesSection boot={boot} refresh={refresh} />
      <Section
        id="general-keys"
        title="Workspace API keys"
        description={admin ? undefined : "Every member's API keys, for owners and admins to review and revoke."}
      >
        {admin ? (
          <div className="-mt-4">
            <WorkspaceKeysCard currentUserId={boot.user?.id} />
          </div>
        ) : (
          <p className="text-[14px] text-ink-mute">
            Only owners and admins can review workspace keys. Your own keys are in{" "}
            <Link href="/account#api-keys" className="font-medium text-signal-text hover:underline underline-offset-4">
              Account
            </Link>
            .
          </p>
        )}
      </Section>
    </div>
  );
}

function NameSection({ boot, admin }: { boot: Bootstrap; admin: boolean }) {
  const current = boot.workspace.name;
  const [name, setName] = useState(current);
  const [confirming, setConfirming] = useState<string>();
  const blocked = renameBlockedReason(current, name);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!blocked) setConfirming(name.trim());
  };

  return (
    <Section id="general-name" title="Workspace name" description="Shown in the top bar and on invitations. Links keep working when it changes.">
      {admin ? (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <Field label="Name" className="min-w-0 flex-[1_1_18rem]">
            <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          </Field>
          <Button type="submit" variant="quiet" disabled={Boolean(blocked)} disabledReason={blocked}>
            Rename…
          </Button>
        </form>
      ) : (
        <div>
          <p className="text-[15px] font-medium text-ink">{current}</p>
          <p className="mt-1 text-[13.5px] text-ink-mute">Only owners and admins can rename the workspace.</p>
        </div>
      )}
      {confirming && (
        <ActionConfirm
          open
          onClose={() => setConfirming(undefined)}
          actionId="workspace.rename"
          input={{ name: confirming }}
          title={`Rename “${current}” to “${confirming}”`}
          confirmLabel="Rename workspace"
        />
      )}
    </Section>
  );
}

type Confirmation = { kind: "transfer"; member: Member } | { kind: "leave" };

function OwnerSection({ boot, refresh }: { boot: Bootstrap; refresh: () => void }) {
  const router = useRouter();
  const workspaceId = boot.workspace.id;
  const sharing = useWorkspaceSharing(workspaceId);
  const [pick, setPick] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState("");
  const data = sharing.data;

  let body: ReactNode;
  if (!data) {
    body = sharing.error ? (
      <div className="space-y-3">
        <ErrorNote error={sharing.error} />
        <Button variant="quiet" onClick={sharing.refresh}>
          Retry loading the owner
        </Button>
      </div>
    ) : (
      <div role="status" aria-label="Loading the owner" className="flex items-center gap-3.5">
        <Skeleton width={38} height={38} round />
        <div className="flex-1 space-y-1.5">
          <Skeleton height={14} width="30%" />
          <Skeleton height={11} width="45%" />
        </div>
      </div>
    );
  } else {
    const ownerId = data.workspace.ownerId;
    const owner = data.members.find((m) => m.id === ownerId);
    const candidates = transferCandidates(data.members, ownerId, boot.user?.id);
    body = (
      <div className="space-y-6">
        {owner ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <MemberIdentity name={owner.name} email={owner.email} you={owner.id === boot.user?.id} />
            <Chip tone="neutral">Owner</Chip>
          </div>
        ) : (
          <p className="text-[14px] text-ink-mute">
            {data.isOwner ? "You own this workspace." : "The owner isn't listed among the members."}
          </p>
        )}

        {data.isOwner ? (
          <div className="space-y-3 rounded-card border border-line p-4">
            <div>
              <h3 className="text-[15px] font-medium text-ink">Transfer ownership</h3>
              <p className="mt-1 text-[13.5px] leading-5 text-ink-mute">
                The new owner controls admin access and future transfers. You remain an admin. Transfer before you leave
                the workspace or delete your account.
              </p>
            </div>
            {candidates.length > 0 ? (
              <div className="flex flex-wrap items-end gap-3">
                <Field label="New owner" className="min-w-0 flex-[1_1_16rem]">
                  <Select
                    value={pick}
                    disabled={busy}
                    onChange={(e) => setPick(e.target.value)}
                    options={[
                      { value: "", label: "Choose a member" },
                      ...candidates.map((m) => ({ value: m.id, label: m.name + " · " + m.email })),
                    ]}
                  />
                </Field>
                <Button
                  variant="quiet"
                  disabled={!pick || busy}
                  disabledReason="Choose a member first."
                  onClick={() => {
                    const member = candidates.find((m) => m.id === pick);
                    if (member) setConfirmation({ kind: "transfer", member });
                  }}
                >
                  Transfer ownership…
                </Button>
              </div>
            ) : (
              <p className="text-[13.5px] text-ink-mute">
                Invite someone and have them accept before transferring ownership.{" "}
                <Link href="/workspace/team" className="font-medium text-signal-text hover:underline underline-offset-4">
                  Team &amp; access
                </Link>
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line p-4">
            <div className="min-w-0 flex-[1_1_18rem]">
              <h3 className="text-[15px] font-medium text-ink">Leave workspace</h3>
              <p className="mt-1 text-[13.5px] leading-5 text-ink-mute">
                You lose access to every project in {data.workspace.name}. An admin can invite you back.
              </p>
            </div>
            <Button
              variant="quiet"
              disabled={busy || !boot.auth.configured}
              disabledReason="Leaving needs a signed-in account."
              onClick={() => setConfirmation({ kind: "leave" })}
            >
              Leave workspace…
            </Button>
          </div>
        )}
        {notice && (
          <p role="status" className="text-[14px] text-ink">
            {notice}
          </p>
        )}
      </div>
    );
  }

  const close = () => {
    if (busy) return;
    setConfirmation(null);
    setTyped("");
    setError(undefined);
  };

  const confirm = async () => {
    if (!confirmation || !data) return;
    setBusy(true);
    setError(undefined);
    try {
      if (confirmation.kind === "transfer") {
        await transferOwnership(workspaceId, confirmation.member.id);
        setNotice("Ownership transferred to " + confirmation.member.name + ". You remain an admin.");
        setPick("");
      } else {
        await leaveWorkspace(workspaceId);
      }
      sharing.refresh();
      refresh();
      setConfirmation(null);
      setTyped("");
      if (confirmation.kind === "leave") {
        router.push(boot.workspaces.length > 1 ? "/overview" : "/onboarding?step=1");
        router.refresh();
      }
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  };

  const wsName = boot.workspace.name;
  const typedOk = confirmation?.kind !== "transfer" || typed === wsName;

  return (
    <Section id="general-owner" title="Owner" description="The owner manages admins and can hand the workspace to someone else.">
      {body}
      <Dialog
        open={!!confirmation}
        onClose={close}
        tone="danger"
        width={520}
        title={confirmation?.kind === "transfer" ? "Transfer ownership of " + wsName : "Leave " + wsName}
        footer={
          <>
            <Button variant="quiet" disabled={busy} disabledReason="Wait for the current request." onClick={close}>
              Cancel
            </Button>
            <Button
              variant="danger"
              busy={busy}
              disabled={!typedOk}
              disabledReason={"Type " + wsName + " to confirm."}
              onClick={() => void confirm()}
            >
              {confirmation?.kind === "transfer" ? "Transfer ownership" : "Leave workspace"}
            </Button>
          </>
        }
      >
        <div className="space-y-4 text-[14px] leading-relaxed text-ink-mute">
          {confirmation?.kind === "leave" && (
            <p>
              You will lose access to every project in {wsName}. Your work and audit history remain. You will need a new
              invitation to return.
            </p>
          )}
          {confirmation?.kind === "transfer" && (
            <>
              <p>
                <strong className="text-ink">
                  {confirmation.member.name} ({confirmation.member.email})
                </strong>{" "}
                will own this workspace. You remain an admin, and only the new owner can transfer ownership back or manage
                admin access.
              </p>
              <Field label={"Type " + wsName + " to confirm"}>
                <Input autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
              </Field>
            </>
          )}
          {!!error && <ErrorNote error={error} />}
        </div>
      </Dialog>
    </Section>
  );
}

function WorkspacesSection({ boot, refresh }: { boot: Bootstrap; refresh: () => void }) {
  const [switching, setSwitching] = useState<string>();
  const [error, setError] = useState<unknown>();

  const select = async (workspaceId: string) => {
    setSwitching(workspaceId);
    setError(undefined);
    try {
      await api("/api/workspace/select", { method: "POST", body: JSON.stringify({ workspaceId }) });
      refresh();
    } catch (cause) {
      setError(cause);
    } finally {
      setSwitching(undefined);
    }
  };

  return (
    <Section
      id="general-workspaces"
      title="Your workspaces"
      description="Every workspace you belong to. Switching changes what Zenith shows in this browser."
      action={
        <Link href="/invite" className="text-[13.5px] font-medium text-signal-text hover:underline underline-offset-4">
          Your invitations
        </Link>
      }
    >
      {error ? <ErrorNote error={error} className="mb-3" /> : null}
      <ul className="border-t border-line">
        {boot.workspaces.map((ws) => {
          const current = ws.id === boot.workspace.id;
          return (
            <ListRow
              key={ws.id}
              as="li"
              leading={
                <IconTile size={36}>
                  <Building2 aria-hidden="true" />
                </IconTile>
              }
              title={ws.name}
              subtitle={roleLabel(ws.role) + (current ? " · Current workspace" : "")}
              chevron={false}
              trailing={
                current ? (
                  <Chip tone="neutral">Current</Chip>
                ) : (
                  <Button
                    size="sm"
                    variant="quiet"
                    busy={switching === ws.id}
                    disabled={!!switching}
                    disabledReason="Switching workspaces — wait a moment."
                    aria-label={"Switch to " + ws.name}
                    onClick={() => void select(ws.id)}
                  >
                    Switch
                  </Button>
                )
              }
            />
          );
        })}
      </ul>
    </Section>
  );
}
