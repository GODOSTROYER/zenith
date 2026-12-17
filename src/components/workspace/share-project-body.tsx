"use client";
/**
 * The contents of the Share project sheet (sheet "project-sharing-header-and-
 * invitations"): who to invite, the project role, Send invitation, then the
 * copy-link step; and the restricted project link.
 *
 * What is real: typed emails become workspace invitations through
 * `POST /api/workspace/invites` (admins only — Zenith never emails them, so
 * Send always ends on the copy-link step), and Copy link copies `/p/<slug>`.
 * What is not: membership is workspace-wide (PLAN D5), so the suggested people
 * are example data (`access.suggestions`) and "sharing" with them runs the
 * `access.grantProject` write stub, which says that nothing was changed.
 */
import { useId, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { Box, ChevronRight, Link2, UserPlus, X } from "lucide-react";
import type { WorkspaceRole } from "@/lib/domain/roles";
import { access, type InviteSuggestion } from "@/lib/stubs/access";
import { roleDescription } from "@/lib/view/team-access-members";
import { roleLabel } from "@/lib/view/roles";
import { absoluteUrl, copyText, invite } from "@/lib/client/team-access-sharing";
import { useShell } from "@/components/shell/shell-context";
import { projectPath } from "@/components/shell/destinations";
import { ErrorNote } from "@/components/screens/action-confirm";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { MemberIdentity } from "@/components/screens/member-identity";
import { useStubAction, useStubRead } from "@/components/screens/use-stub";
import { AddressField } from "@/components/ui/address-field";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { cx } from "@/lib/format";

export interface ShareProjectRef {
  id: string;
  slug: string;
  name: string;
}

/** A project role in the sheet: no Admin (as drawn). */
export type ShareRole = Extract<WorkspaceRole, "viewer" | "editor">;

/** One row of the candidate list: an example suggestion, or an email typed here. */
export interface ShareCandidate {
  key: string;
  name: string;
  email: string;
  source: "suggestion" | "typed";
  /** set when a suggestion is already a workspace member */
  memberId?: string;
}

export type SendResult = { email: string; ok: true; url: string } | { email: string; ok: false; error: unknown };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Lower-case and validate a typed address; a message when it can't be added. */
export function checkEmail(raw: string, taken: readonly string[]): { email: string } | { error: string } {
  const email = raw.trim().toLowerCase();
  if (!email) return { error: "Type an email address first." };
  if (!EMAIL.test(email) || email.length > 254) return { error: "That doesn't look like an email address." };
  if (taken.includes(email)) return { error: "That person is already in the list." };
  return { email };
}

/** Why Send is unavailable, or undefined when it can run. */
export function sendBlockedReason(selected: number, busy: boolean): string | undefined {
  if (busy) return "Sending — wait for the current invitations.";
  if (selected === 0) return "Choose someone to invite, or add an email address.";
  return undefined;
}

export function ShareProjectBody({
  project,
  onClose,
  showHeader = true,
}: {
  project: ShareProjectRef;
  onClose: () => void;
  /** the popover draws its own header; the phone sheet uses the Drawer's */
  showHeader?: boolean;
}) {
  const { boot, error: bootError, refresh } = useShell();
  const whoHref = "/workspace/team?project=" + encodeURIComponent(project.slug);

  let body: ReactNode;
  if (!boot || bootError) {
    body = bootError ? (
      <div className="space-y-3">
        <ErrorNote error={bootError} />
        <Button variant="quiet" size="sm" onClick={refresh}>
          Retry
        </Button>
      </div>
    ) : (
      <div role="status" aria-label="Loading sharing" className="space-y-2.5">
        <Skeleton height={60} />
        <Skeleton height={60} />
        <Skeleton height={40} />
      </div>
    );
  } else if (boot.role !== "admin") {
    body = (
      <div className="space-y-3" data-testid="share-restricted">
        <InviteHeading whoHref={whoHref} onNavigate={onClose} />
        <p className="text-[13.5px] leading-5 text-ink-mute">
          Only owners and admins can invite people. Ask one of them to add someone, or copy the link below for people
          who already have access.
        </p>
      </div>
    );
  } else {
    body = (
      <InviteForm
        key={boot.workspace.id}
        project={project}
        workspaceId={boot.workspace.id}
        workspaceName={boot.workspace.name}
        environments={boot.environments}
        whoHref={whoHref}
        onClose={onClose}
      />
    );
  }

  return (
    <div className="text-ink">
      {showHeader && <SheetHeader project={project} onClose={onClose} />}
      {!showHeader && <ProjectLine name={project.name} className="pb-4" />}
      <div className={cx("border-t border-line pt-5", showHeader && "mx-5")}>{body}</div>
      <RestrictedLink slug={project.slug} className={showHeader ? "mx-5" : undefined} />
    </div>
  );
}

/* --------------------------------- pieces --------------------------------- */

function ProjectLine({ name, className }: { name: string; className?: string }) {
  return (
    <p className={cx("flex min-w-0 items-center gap-2 text-[14px] text-ink-mute", className)}>
      <Box className="h-[15px] w-[15px] shrink-0" aria-hidden="true" />
      <span className="min-w-0 truncate">{name}</span>
    </p>
  );
}

function SheetHeader({ project, onClose }: { project: ShareProjectRef; onClose: () => void }) {
  return (
    <div className="px-5 pt-4 pb-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex min-w-0 items-center gap-2.5 text-[18px] font-semibold leading-7">
          <UserPlus className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
          Share project
        </h2>
        <Button variant="ghost" size="sm" aria-label="Close" onClick={onClose} icon={<X className="h-4 w-4" aria-hidden="true" />} />
      </div>
      <ProjectLine name={project.name} className="mt-1.5" />
    </div>
  );
}

function InviteHeading({ whoHref, onNavigate, chip }: { whoHref: string; onNavigate: () => void; chip?: ReactNode }) {
  return (
    <div className="flex min-h-6 items-center justify-between gap-3">
      <span className="flex min-w-0 items-center gap-2">
        <h3 className="text-[14px] font-medium">Invite by email</h3>
        {chip}
      </span>
      <Link
        href={whoHref}
        onClick={onNavigate}
        className="inline-flex shrink-0 items-center gap-1 text-[13.5px] font-medium text-signal-text hover:underline underline-offset-4"
      >
        Who has access
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
      </Link>
    </div>
  );
}

function CandidateRow({
  candidate,
  checked,
  onToggle,
  onRemove,
  disabled,
}: {
  candidate: ShareCandidate;
  checked: boolean;
  onToggle: (checked: boolean) => void;
  onRemove?: () => void;
  disabled: boolean;
}) {
  const id = useId();
  const typed = candidate.source === "typed";
  return (
    <li
      className={cx(
        "flex min-h-[60px] items-center gap-3 rounded-card border px-3.5 py-2.5 transition-colors duration-[var(--dur-fast)]",
        checked ? "border-signal/50 bg-signal-dim" : "border-line hover:bg-inset"
      )}
    >
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
        <MemberIdentity
          size="sm"
          name={typed ? candidate.email : candidate.name}
          email={typed ? undefined : candidate.email}
          detail={typed ? "New invitation link" : undefined}
        />
      </label>
      {onRemove && (
        <Button
          variant="ghost"
          size="sm"
          aria-label={"Remove " + candidate.email}
          disabled={disabled}
          disabledReason="Wait for the invitations to finish."
          onClick={onRemove}
          icon={<X className="h-3.5 w-3.5" aria-hidden="true" />}
        />
      )}
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        disabledReason="Wait for the invitations to finish."
        onChange={onToggle}
        label={<span className="sr-only">{"Invite " + (typed ? candidate.email : candidate.name)}</span>}
        className="shrink-0"
      />
    </li>
  );
}

function InviteForm({
  project,
  workspaceId,
  workspaceName,
  environments,
  whoHref,
  onClose,
}: {
  project: ShareProjectRef;
  workspaceId: string;
  workspaceName: string;
  environments: Parameters<typeof roleDescription>[1];
  whoHref: string;
  onClose: () => void;
}) {
  const suggestions = useStubRead(access.suggestions, workspaceId, { projectId: project.id });
  const grant = useStubAction(access.grantProject);
  const [typed, setTyped] = useState<ShareCandidate[]>([]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string>();
  const [role, setRole] = useState<ShareRole>("viewer");
  const [busy, setBusy] = useState(false);
  const [approvedScope, setApprovedScope] = useState("");
  const [sent, setSent] = useState<SendResult[]>();
  const emailId = useId();

  const suggested: ShareCandidate[] = (suggestions.data ?? []).map((s: InviteSuggestion) => ({
    key: "s:" + s.email,
    name: s.name,
    email: s.email,
    source: "suggestion",
    memberId: s.memberId,
  }));
  const candidates = [...suggested, ...typed];
  const chosen = candidates.filter((c) => selected.has(c.key));
  const invitees = chosen.filter((c) => c.source === "typed");
  // A change to the recipients or role invalidates the previous confirmation.
  const scopeKey = JSON.stringify([workspaceId, role, ...invitees.map((c) => c.email).sort()]);
  const scopeNeedsApproval = invitees.length > 0 && approvedScope !== scopeKey;
  const blocked = sendBlockedReason(chosen.length, busy) ||
    (scopeNeedsApproval ? "Confirm workspace-wide access before creating invitation links." : undefined);

  const toggle = (key: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const add = (event: FormEvent) => {
    event.preventDefault();
    const checked = checkEmail(draft, candidates.map((c) => c.email.toLowerCase()));
    if ("error" in checked) {
      setDraftError(checked.error);
      return;
    }
    const key = "t:" + checked.email;
    setTyped((prev) => [...prev, { key, name: checked.email, email: checked.email, source: "typed" }]);
    toggle(key, true);
    setDraft("");
    setDraftError(undefined);
  };

  const send = async () => {
    if (blocked) return;
    setBusy(true);
    try {
      const people = chosen.filter((c) => c.source === "suggestion");
      const emails = invitees;
      // Suggested people are example data: sharing one project with them is the write stub.
      if (people.length > 0) await grant.run({ workspaceId, memberId: people[0].memberId ?? people[0].email, projectId: project.id, role });
      if (emails.length === 0) return;
      const results: SendResult[] = [];
      for (const person of emails) {
        try {
          const created = await invite(workspaceId, person.email, role);
          results.push({ email: person.email, ok: true, url: created.inviteUrl });
        } catch (error) {
          results.push({ email: person.email, ok: false, error });
        }
      }
      setSent(results);
      const done = new Set(results.filter((r) => r.ok).map((r) => "t:" + r.email));
      setTyped((prev) => prev.filter((c) => !done.has(c.key)));
      setSelected((prev) => new Set([...prev].filter((key) => !done.has(key))));
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <CopyLinkStep
        results={sent}
        role={role}
        workspaceName={workspaceName}
        onMore={() => setSent(undefined)}
        onDone={onClose}
      />
    );
  }

  return (
    <div className="space-y-4">
      <InviteHeading
        whoHref={whoHref}
        onNavigate={onClose}
        chip={suggested.length > 0 ? <ExampleDataChip stubId={access.suggestions.info.id} label={access.suggestions.info.label} /> : undefined}
      />

      {suggestions.loading && !suggestions.data ? (
        <div className="space-y-2">
          <Skeleton height={60} />
          <Skeleton height={60} />
        </div>
      ) : candidates.length > 0 ? (
        <ul className="space-y-2" aria-label="People to invite">
          {candidates.map((c) => (
            <CandidateRow
              key={c.key}
              candidate={c}
              checked={selected.has(c.key)}
              disabled={busy}
              onToggle={(on) => toggle(c.key, on)}
              onRemove={
                c.source === "typed"
                  ? () => {
                      setTyped((prev) => prev.filter((t) => t.key !== c.key));
                      toggle(c.key, false);
                    }
                  : undefined
              }
            />
          ))}
        </ul>
      ) : null}

      <form onSubmit={add} noValidate className="space-y-1.5">
        <label htmlFor={emailId} className="sr-only">
          Email address to invite
        </label>
        <div className="flex gap-2">
          <Input
            id={emailId}
            type="email"
            inputMode="email"
            autoComplete="off"
            placeholder="Add an email address"
            value={draft}
            disabled={busy}
            aria-invalid={draftError ? true : undefined}
            onChange={(e) => {
              setDraft(e.target.value);
              if (draftError) setDraftError(undefined);
            }}
            className="min-w-0 flex-1"
          />
          <Button type="submit" variant="quiet" disabled={busy} disabledReason="Wait for the invitations to finish.">
            Add
          </Button>
        </div>
        {draftError && (
          <p role="alert" className="text-[13px] text-err">
            {draftError}
          </p>
        )}
      </form>

      <div className="space-y-2.5">
        <h3 className="text-[14px] font-medium">{invitees.length ? "Workspace role" : "Project role"}</h3>
        <SegmentedControl<ShareRole>
          label={invitees.length ? "Workspace role" : "Project role"}
          appearance="tinted"
          block
          value={role}
          onChange={setRole}
          options={[
            { value: "viewer", label: "Viewer" },
            { value: "editor", label: "Developer" },
          ]}
          className="[&>button]:h-10"
        />
        <p className="text-[13.5px] leading-5 text-ink-mute">{roleDescription(role, environments)}</p>
      </div>

      {invitees.length > 0 && (
        <Checkbox
          checked={!scopeNeedsApproval}
          disabled={busy}
          disabledReason="Wait for the invitations to finish."
          onChange={(checked) => setApprovedScope(checked ? scopeKey : "")}
          label={<>Invite to <strong>every project in {workspaceName}</strong> as {roleLabel(role)}.</>}
          help="Project-only invitations are not available. You will copy a link for each person; no email is sent."
        />
      )}
      <Button
        variant="primary"
        block
        className="mt-2"
        busy={busy}
        disabled={Boolean(blocked)}
        disabledReason={blocked}
        onClick={() => void send()}
      >
        {invitees.length ? "Create invitation links" : "Send invitation"}
      </Button>
      {grant.last && !busy && <p className="text-[13px] leading-5 text-ink-mute">{grant.last.message}</p>}
    </div>
  );
}

function CopyLinkStep({
  results,
  role,
  workspaceName,
  onMore,
  onDone,
}: {
  results: SendResult[];
  role: ShareRole;
  workspaceName: string;
  onMore: () => void;
  onDone: () => void;
}) {
  const made = results.filter((r): r is Extract<SendResult, { ok: true }> => r.ok);
  const failed = results.filter((r): r is Extract<SendResult, { ok: false }> => !r.ok);
  return (
    <div className="space-y-4" data-testid="share-copy-links">
      <div className="space-y-1">
        <h3 className="text-[15px] font-semibold">
          {made.length === 0 ? "No invitation was created" : made.length === 1 ? "Send this invitation link" : "Send these invitation links"}
        </h3>
        {made.length > 0 && (
          <p className="text-[13.5px] leading-5 text-ink-mute">
            Zenith doesn&apos;t email invitations — copy each link and send it yourself. They must sign in with that
            email to accept.
          </p>
        )}
      </div>
      {made.length > 0 && (
        <ul className="space-y-3">
          {made.map((r) => (
            <li key={r.email} className="space-y-1.5">
              <p className="truncate text-[13.5px] font-medium" title={r.email}>
                {r.email}
              </p>
              <AddressField value={r.url} label={"Invitation link for " + r.email} />
            </li>
          ))}
        </ul>
      )}
      {failed.map((r) => (
        <div key={r.email} className="space-y-1">
          <p className="text-[13.5px] font-medium">{r.email}</p>
          <ErrorNote error={r.error} />
        </div>
      ))}
      {made.length > 0 && (
        <Callout tone="info">
          Access is workspace-wide today: once they accept, they join {workspaceName} as {roleLabel(role)} and can open
          every project in it.
        </Callout>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="quiet" onClick={onMore}>
          {failed.length > 0 ? "Back to invitations" : "Invite more people"}
        </Button>
        <Button variant="primary" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** "Restricted link — Only people with access can open it." + Copy link (the project URL). */
export function RestrictedLink({ slug, className }: { slug: string; className?: string }) {
  const [state, setState] = useState<"idle" | "copied" | { failed: string }>("idle");
  const copy = async () => {
    const url = absoluteUrl(projectPath(slug));
    setState((await copyText(url)) ? "copied" : { failed: url });
  };
  return (
    <div className={cx("mt-5 border-t border-line pt-4 pb-5", className)}>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[14px] font-medium">Restricted link</p>
          <p className="text-[13px] leading-5 text-ink-mute">Only people with access can open it.</p>
        </div>
        <Button
          variant="quiet"
          className="shrink-0"
          onClick={() => void copy()}
          icon={<Link2 className="h-4 w-4" aria-hidden="true" />}
        >
          {state === "copied" ? "Copied" : "Copy link"}
        </Button>
      </div>
      <span aria-live="polite" className="sr-only">
        {state === "copied" ? "Project link copied" : ""}
      </span>
      {typeof state === "object" && (
        <div className="mt-3 space-y-1.5">
          <p className="text-[13px] text-ink-mute">Your browser blocked copying. Select the link:</p>
          <Input readOnly value={state.failed} onFocus={(e) => e.target.select()} aria-label="Project link" />
        </div>
      )}
    </div>
  );
}
