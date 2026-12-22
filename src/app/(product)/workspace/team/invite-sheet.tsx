"use client";
/**
 * 31 Invite teammates — the right-hand sheet over Team & access
 * (`/workspace/team?invite=1`; full screen on phones).
 *
 * Real: one workspace-wide invitation per address (`POST /api/workspace/invites`),
 * then the copy-link step — Zenith never emails an invitation.
 * The scope is explicitly the whole workspace. Deployment access is a preview
 * of the workspace role and existing environment policy, not a personal grant.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { WorkspaceRole } from "@/lib/domain/roles";
import type { Environment } from "@/lib/domain/types";
import { invite, type SharingPayload } from "@/lib/client/team-access-sharing";
import { errorText } from "@/components/screens/use-run-action";
import {
  InviteEmailField,
  allEmails,
  emailProblem,
} from "@/components/workspace/invite-email-field";
import { InviteAdmissionNote } from "@/components/workspace/invite-admission-note";
import { InviteLinkList, type CreatedInvite, type FailedInvite } from "@/components/workspace/invite-link-list";
import { TeamDeployAccess } from "@/components/workspace/team-deploy-access";
import { TeamRolePicker } from "@/components/workspace/team-role-picker";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";

export interface InviteSheetProps {
  privateBeta?: boolean;
  open: boolean;
  onClose: () => void;
  data: SharingPayload;
  environments: readonly Environment[];
  /** refetch the roster after invitations were created */
  onCreated: () => void;
}

type Phase = { step: "form" } | { step: "sent"; created: CreatedInvite[]; failed: FailedInvite[] };

/** lower-cased email → why it can't be invited again */
export function takenEmails(data: Pick<SharingPayload, "members" | "invites">): Map<string, string> {
  const taken = new Map<string, string>();
  for (const m of data.members) taken.set(m.email.toLowerCase(), "is already a member");
  for (const i of data.invites)
    if (!i.acceptedAt && !i.revokedAt && !(i.expiresAt && Date.parse(i.expiresAt) <= Date.now()))
      taken.set(i.email.toLowerCase(), "already has a pending invitation");
  return taken;
}

export function InviteSheet({ privateBeta, open, onClose, data, environments, onCreated }: InviteSheetProps) {
  const workspaceId = data.workspace.id;
  const [emails, setEmails] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [role, setRole] = useState<WorkspaceRole>("editor");
  const [busy, setBusy] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<Phase>({ step: "form" });
  const sending = useRef(false);

  // A fresh sheet each time it opens.
  useEffect(() => {
    if (!open) return;
    setEmails([]);
    setDraft("");
    setRole("editor");
    setServerErrors({});
    setPhase({ step: "form" });
  }, [open]);

  const taken = useMemo(() => takenEmails(data), [data]);
  const list = allEmails(emails, draft);
  const problems = list.filter((e) => serverErrors[e] ?? emailProblem(e, taken));

  const sendReason =
    !data.canManageMembers
      ? "Only workspace admins and the owner can invite teammates."
      : list.length === 0
        ? "Add at least one email address."
        : problems.length > 0
          ? "Fix or remove the addresses marked in red."
          : undefined;

  const send = async () => {
    if (sendReason || sending.current) return;
    sending.current = true;
    setEmails(list);
    setDraft("");
    setBusy(true);
    const created: CreatedInvite[] = [];
    const failed: FailedInvite[] = [];
    try {
      for (const email of list) {
        try {
          const result = await invite(workspaceId, email, role);
          created.push({ email, url: result.inviteUrl });
        } catch (e) {
          failed.push({ email, message: errorText(e).message });
        }
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
    if (created.length > 0) onCreated();
    if (created.length === 0) {
      // Nothing was created: keep the form, with each address's reason inline.
      setServerErrors(Object.fromEntries(failed.map((f) => [f.email, `— ${f.message.replace(/\.$/, "")}`])));
      return;
    }
    setPhase({ step: "sent", created, failed });
  };

  const retryFailed = (failed: FailedInvite[]) => {
    setEmails(failed.map((f) => f.email));
    setServerErrors({});
    setPhase({ step: "form" });
  };

  const footer =
    phase.step === "sent" ? (
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-3">
        <Button variant="quiet" size="lg" onClick={() => setPhase({ step: "form" })} className="px-7">
          Invite more
        </Button>
        <Button variant="quiet" size="lg" block onClick={onClose}>
          Done
        </Button>
      </div>
    ) : (
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-3">
        <Button variant="quiet" size="lg" onClick={onClose} className="px-7">
          Cancel
        </Button>
        <Button
          variant="primary"
          size="lg"
          block
          busy={busy}
          disabled={Boolean(sendReason)}
          disabledReason={sendReason}
          onClick={() => void send()}
        >
          {list.length > 1 ? `Create ${list.length} workspace invitations` : "Create workspace invitation"}
        </Button>
      </div>
    );

  return (
    <Drawer open={open} onClose={onClose} title="Invite to workspace" width={488} footer={footer}>
      {phase.step === "sent" ? (
        <div className="space-y-5">
          <InviteLinkList created={phase.created} failed={phase.failed} />
          {phase.failed.length > 0 && (
            <Button variant="quiet" onClick={() => retryFailed(phase.failed)}>
              Try the {phase.failed.length === 1 ? "failed address" : "failed addresses"} again
            </Button>
          )}
        </div>
      ) : (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <div>
            <InviteEmailField
              emails={emails}
              onEmailsChange={(next) => {
                setEmails(next);
                setServerErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => next.includes(k))));
              }}
              draft={draft}
              onDraftChange={setDraft}
              taken={taken}
              serverErrors={serverErrors}
              disabled={busy}
            />
          </div>

          <div className="rounded-card bg-inset px-3.5 py-3">
            <h3 className="text-[15px] font-semibold text-ink">All projects</h3>
            <p className="mt-1 text-[14px] leading-5 text-ink-mute">
              Once accepted, each invitation grants access to every project in {data.workspace.name}.
              Zenith creates seven-day links for you to share; no email is sent.
            </p>
            <InviteAdmissionNote privateBeta={privateBeta} />
          </div>

          <TeamRolePicker
            value={role}
            onChange={setRole}
            environments={environments}
            canGrantAdmin={data.canManageAdmins}
          />

          <TeamDeployAccess role={role} environments={environments} />
        </form>
      )}
    </Drawer>
  );
}
