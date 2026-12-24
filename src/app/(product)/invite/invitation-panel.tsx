"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Mail } from "lucide-react";
import { DetailCard } from "@/components/flow/detail-card";
import { FocusedFlow } from "@/components/flow/focused-flow";
import { IconTile } from "@/components/ui/icon-tile";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { api, ApiError, useJson } from "@/lib/client/api";
import type { Invite } from "@/lib/domain/types";
import { fmtDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/client";
import { TEXT_LINK } from "@/app/(product)/account/account-styles";

interface WorkspaceInvitation extends Invite {
  workspaceName: string;
  expiresAt?: string;
  revokedAt?: string;
}

interface InvitationInbox {
  email: string;
  invitations: WorkspaceInvitation[];
}

const ROLE_HELP: Record<Invite["role"], string> = {
  viewer: "Read workspace projects and activity.",
  editor: "Create and update projects and run permitted operations.",
  admin: "Manage workspace projects, settings, viewers, and editors. The owner controls admin access.",
};

/**
 * Accepting an invitation is an access change, so the server may ask for an
 * authenticator step-up first (403 "Verify your authenticator…"). Generic
 * routes only carry `{ message, fix }` on the wire, not the `mfa_required`
 * code, so this reads the refusal's own words: its fix names /account/mfa/.
 */
const needsAuthenticator = (error: ApiError): boolean =>
  error.status === 403 && (/authenticator/i.test(error.message) || /\/account\/mfa\//.test(error.fix ?? ""));

/**
 * Whether this account already has a verified TOTP factor: decides between
 * setting one up and verifying one. `undefined` when it cannot be told (no
 * Supabase client, a provider error); the panel then offers both.
 */
async function hasVerifiedFactor(): Promise<boolean | undefined> {
  try {
    const answer = await createClient().auth.mfa.listFactors();
    if (answer.error) return undefined;
    return answer.data.totp.some((factor) => factor.status === "verified");
  } catch {
    return undefined;
  }
}

interface AuthenticatorStep {
  workspaceName: string;
  /** Back to this exact invitation once the step-up is done. */
  next: string;
  hasFactor?: boolean;
}

/**
 * The step-up refusal as something to click. A new invitee has no factor, so
 * the challenge page alone (what the raw error names) is a dead end for them:
 * they are sent to set one up, and come back here to accept.
 */
function AuthenticatorRequired({ step }: { step: AuthenticatorStep }) {
  const next = encodeURIComponent(step.next);
  const enrol = `/account/mfa/enrol?next=${next}`;
  const challenge = `/account/mfa/challenge?next=${next}`;
  const link = TEXT_LINK;
  if (step.hasFactor)
    return (
      <Callout tone="warn" title={`Verify your authenticator to join ${step.workspaceName}`}>
        <p>Joining a workspace changes who can reach its projects, so Zenith asks for a code from your authenticator app first. Verify it, then accept the invitation again.</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Link href={challenge} className={link}>Verify your authenticator</Link>
        </div>
      </Callout>
    );
  return (
    <Callout tone="warn" title={`Set up an authenticator to join ${step.workspaceName}`}>
      <p>To join, first set up an authenticator app. This protects the workspace: joining changes who can reach its projects, so Zenith checks a one-time code from your phone first.</p>
      <p className="mt-2">It takes a minute. You will come back here to accept the invitation.</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Link href={enrol} className={link}>Set up an authenticator</Link>
        {step.hasFactor === undefined ? <Link href={challenge} className={link}>I already have one: verify it</Link> : null}
      </div>
    </Callout>
  );
}

function unavailableReason(invite: WorkspaceInvitation): string | undefined {
  if (invite.revokedAt) return "This invitation was revoked. Ask a workspace admin for a new invitation.";
  if (invite.acceptedAt) return "This invitation has already been accepted.";
  if (invite.expiresAt && Date.parse(invite.expiresAt) <= Date.now())
    return "This invitation has expired. Ask a workspace admin for a new invitation.";
  return undefined;
}

export function InvitationPanel({ inviteId }: { inviteId: string | null }) {
  const router = useRouter();
  const shell = useShell();
  // A new account may not have a workspace for bootstrap yet. This inbox only
  // needs the authenticated identity, so it must never wait for the shell.
  const inbox = useJson<InvitationInbox>("/api/workspace/invitations");
  const [accepting, setAccepting] = useState<string>();
  const [acceptError, setAcceptError] = useState<ApiError>();
  const [authenticator, setAuthenticator] = useState<AuthenticatorStep>();
  const submitting = useRef(false);
  const email = inbox.data?.email ?? shell.boot?.user?.email;
  const invitations = inbox.data?.invitations ?? [];
  const visible = inviteId ? invitations.filter((invite) => invite.id === inviteId) : invitations;
  const next = inviteId ? `/invite?invite=${encodeURIComponent(inviteId)}` : "/invite";

  async function accept(invite: WorkspaceInvitation) {
    if (submitting.current) return;
    submitting.current = true;
    setAccepting(invite.id);
    setAcceptError(undefined);
    setAuthenticator(undefined);
    try {
      // The server checks the signed-in email, lifetime, and offered role,
      // then selects this workspace. No client-supplied role or email is sent.
      await api(`/api/workspace/invites/${encodeURIComponent(invite.id)}/accept`, { method: "POST" });
      shell.refresh();
      router.push("/overview");
      router.refresh();
    } catch (error) {
      if (error instanceof ApiError && needsAuthenticator(error)) {
        // Nothing changed server-side; the invitation is still there to accept.
        setAuthenticator({
          workspaceName: invite.workspaceName,
          next: `/invite?invite=${encodeURIComponent(invite.id)}`,
          hasFactor: await hasVerifiedFactor(),
        });
        return;
      }
      setAcceptError(error instanceof ApiError ? error : new ApiError("The invitation could not be accepted. Please try again.", 0));
      inbox.refresh();
    } finally {
      submitting.current = false;
      setAccepting(undefined);
    }
  }

  return (
    <div className="h-full overflow-y-auto">
    <FocusedFlow
      title={inviteId ? "Workspace invitation" : "Workspace invitations"}
      subtitle={
        <>
          Join a workspace with the access its admin has offered you.
          {email ? <span className="mt-2 block break-all text-[14px]">Signed in as <span className="text-ink">{email}</span>.</span> : null}
        </>
      }
      illustration={
        <IconTile tone="signal" size={46}>
          <Mail aria-hidden="true" strokeWidth={1.75} />
        </IconTile>
      }
    >
      <div className="space-y-4">
        {authenticator ? <AuthenticatorRequired step={authenticator} /> : null}

        {acceptError ? (
          <Callout tone="err" title={acceptError.message}>
            {acceptError.fix}
          </Callout>
        ) : null}

        {inbox.error ? (
          <Callout
            tone="err"
            title="Invitations could not be loaded"
            actions={<Button onClick={inbox.refresh}>Try again</Button>}
          >
            <p>{inbox.error.message}</p>
            {inbox.error.fix ? <p className="mt-1">{inbox.error.fix}</p> : null}
          </Callout>
        ) : inbox.loading && !inbox.data ? (
          <p role="status" className="text-[13px] text-ink-mute">Checking your invitations…</p>
        ) : inbox.data && visible.length === 0 ? (
          <Callout tone={inviteId ? "warn" : "info"} title={inviteId ? "This invitation is unavailable" : "No pending invitations"}>
            <p>
              {inviteId
                ? "It may have expired, been revoked, already been accepted, or been sent to a different email address."
                : "There are no pending workspace invitations for your signed-in email address."}
            </p>
            <p className="mt-2">Ask a workspace admin to send a new invitation to the email you use here.</p>
            {inviteId ? <p className="mt-2">To use another email, sign out, sign in with the invited address, and open this invitation link again.</p> : null}
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {inviteId ? (
                <form action="/auth/signout" method="post">
                  <input type="hidden" name="next" value={next} />
                  <Button type="submit">Sign out to use another email</Button>
                </form>
              ) : null}
              {inviteId ? <Link href="/invite" className={TEXT_LINK}>View my pending invitations</Link> : null}
              {shell.boot?.workspace ? <Link href="/overview" className={TEXT_LINK}>Go to workspace</Link> : null}
            </div>
          </Callout>
        ) : visible.map((invite) => {
          const reason = unavailableReason(invite);
          return (
            <DetailCard key={invite.id} title={invite.workspaceName} subtitle="You have been invited to join this workspace.">
              <KeyValueList aria-label={`Invitation to ${invite.workspaceName}`}>
                <KeyValueRow label="Invited email" value={<span className="break-all text-[14px] font-medium text-ink">{invite.email}</span>} />
                <KeyValueRow label="Your role" value={<span className="text-[14px] font-medium text-ink capitalize">{invite.role}</span>} />
                {invite.expiresAt ? (
                  <KeyValueRow label="Expires" value={<time dateTime={invite.expiresAt} className="text-[14px] font-medium text-ink">{fmtDate(invite.expiresAt)}</time>} />
                ) : null}
              </KeyValueList>
              <p className="mt-2 text-[13px] leading-relaxed text-ink-mute">{ROLE_HELP[invite.role]}</p>
              {reason ? <Callout tone="warn" compact className="mt-4">{reason}</Callout> : null}
              <Button
                variant="primary"
                block
                className="mt-5"
                aria-label={`Accept invitation to ${invite.workspaceName}`}
                busy={accepting === invite.id}
                disabled={Boolean(reason) || Boolean(accepting && accepting !== invite.id)}
                disabledReason={reason ?? "Wait for your current invitation to finish."}
                onClick={() => void accept(invite)}
              >
                Accept invitation
              </Button>
              <p className="mt-3 text-[13px] text-ink-mute">Accepting opens {invite.workspaceName} as your active workspace.</p>
            </DetailCard>
          );
        })}
      </div>
    </FocusedFlow>
    </div>
  );
}
