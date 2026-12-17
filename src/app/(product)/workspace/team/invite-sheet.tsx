"use client";
/**
 * 31 Invite teammates — the right-hand sheet over Team & access
 * (`/workspace/team?invite=1`; full screen on phones).
 *
 * Real: one workspace-wide invitation per address (`POST /api/workspace/invites`),
 * then the copy-link step — Zenith never emails an invitation.
 * Derived, read-only: the role sentence and Deployment access (D5).
 * Stubs: Suggested people (`access.suggestions`, example data); a single-project
 * invitation (`access.invite`) — "All projects" is the default and the only
 * scope that sends; picking one project says so and Send then runs the stub;
 * flipping a deployment switch runs `access.setEnvAccess`.
 */
import { useEffect, useMemo, useState } from "react";
import { Plus, ShieldCheck } from "lucide-react";
import type { WorkspaceRole } from "@/lib/domain/roles";
import type { Environment, Project } from "@/lib/domain/types";
import { access } from "@/lib/stubs/access";
import { invite, type SharingPayload } from "@/lib/client/team-access-sharing";
import { envClassAccess } from "@/lib/view/team-access-members";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { useStubAction, useStubRead } from "@/components/screens/use-stub";
import { errorText } from "@/components/screens/use-run-action";
import {
  InviteEmailField,
  allEmails,
  emailProblem,
} from "@/components/workspace/invite-email-field";
import { InviteLinkList, type CreatedInvite, type FailedInvite } from "@/components/workspace/invite-link-list";
import { TeamDeployAccess } from "@/components/workspace/team-deploy-access";
import { TeamRolePicker } from "@/components/workspace/team-role-picker";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";

export const ALL_PROJECTS_SCOPE = "all";
export const SINGLE_PROJECT_NOTE = access.invite.info.label;

export interface InviteSheetProps {
  open: boolean;
  onClose: () => void;
  data: SharingPayload;
  projects: readonly Pick<Project, "id" | "name">[];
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

export function InviteSheet({ open, onClose, data, projects, environments, onCreated }: InviteSheetProps) {
  const workspaceId = data.workspace.id;
  const [emails, setEmails] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [scope, setScope] = useState<string>(ALL_PROJECTS_SCOPE);
  const [exampleName, setExampleName] = useState("");
  const [role, setRole] = useState<WorkspaceRole>("editor");
  const [busy, setBusy] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<Phase>({ step: "form" });
  const scopedInvite = useStubAction(access.invite);

  // A fresh sheet each time it opens.
  useEffect(() => {
    if (!open) return;
    setEmails([]);
    setDraft("");
    setScope(ALL_PROJECTS_SCOPE);
    setExampleName("");
    setRole("editor");
    setServerErrors({});
    setPhase({ step: "form" });
  }, [open]);

  const taken = useMemo(() => takenEmails(data), [data]);
  const suggestions = useStubRead(access.suggestions, workspaceId, scope === ALL_PROJECTS_SCOPE ? {} : { projectId: scope });
  const list = allEmails(emails, draft);
  const problems = list.filter((e) => serverErrors[e] ?? emailProblem(e, taken));
  const scoped = scope !== ALL_PROJECTS_SCOPE;
  const production = envClassAccess(role, environments).find((r) => r.envClass === "production");

  const sendReason =
    list.length === 0
      ? "Add at least one email address."
      : problems.length > 0
        ? "Fix or remove the addresses marked in red."
        : undefined;

  const send = async () => {
    if (sendReason || busy) return;
    setEmails(list);
    setDraft("");
    if (scoped) {
      await scopedInvite.run({ workspaceId, emails: list, role, projectIds: [scope], envAccess: {} });
      return;
    }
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

  const scopeOptions = [
    { value: ALL_PROJECTS_SCOPE, label: "All projects" },
    ...projects.map((p) => ({ value: p.id, label: p.name })),
  ];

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
          busy={busy || scopedInvite.pending}
          disabled={Boolean(sendReason)}
          disabledReason={sendReason}
          onClick={() => void send()}
        >
          {list.length > 1 ? `Send ${list.length} invitations` : "Send invitation"}
        </Button>
      </div>
    );

  return (
    <Drawer open={open} onClose={onClose} title="Invite teammates" width={488} footer={footer}>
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
            <Suggestions
              people={(suggestions.data ?? []).filter((p) => !list.includes(p.email.toLowerCase()) && !taken.has(p.email.toLowerCase()))}
              onPreview={setExampleName}
            />
            {exampleName && <p role="status" className="mt-2 text-[13px] text-ink-mute">{exampleName} is an example contact, not an invitee. Enter a teammate’s email above to create an invitation.</p>}
          </div>

          <div>
            <h3 className="mb-2.5 text-[15px] font-semibold text-ink">Project</h3>
            {scopeOptions.length <= 4 ? (
              <SegmentedControl
                label="Project"
                appearance="tinted"
                block
                options={scopeOptions}
                value={scope}
                onChange={setScope}
                className="[&>button]:h-10"
              />
            ) : (
              <Select aria-label="Project" value={scope} options={scopeOptions} onChange={(e) => setScope(e.target.value)} />
            )}
            {scoped ? (
              <p className="mt-2 text-[14px] leading-5 text-ink-mute">
                {SINGLE_PROJECT_NOTE}.{" "}
                <button
                  type="button"
                  onClick={() => setScope(ALL_PROJECTS_SCOPE)}
                  className="font-semibold text-signal-text underline-offset-4 hover:underline"
                >
                  Invite to all projects instead
                </button>
              </p>
            ) : (
              <p className="mt-2 text-[14px] leading-5 text-ink-mute">
                They&apos;ll be able to open every project in {data.workspace.name}.
              </p>
            )}
          </div>

          <TeamRolePicker
            value={role}
            onChange={setRole}
            environments={environments}
            canGrantAdmin={data.canManageAdmins}
          />

          <TeamDeployAccess role={role} environments={environments} workspaceId={workspaceId} projectId={scoped ? scope : projects[0]?.id} />

          <div className="rounded-card bg-inset px-3.5 py-3">
            <div className="flex items-center justify-between gap-3 text-[14px]">
              <span className="inline-flex items-center gap-2 font-medium text-ink">
                <ShieldCheck aria-hidden="true" className="h-4 w-4 text-signal-text" />
                Production
              </span>
              <span className="font-medium text-ink">{production?.access ?? "View only"}</span>
            </div>
            <p className="mt-1.5 text-[13px] leading-5 text-ink-mute">
              Access starts when they accept the invitation.
            </p>
          </div>
        </form>
      )}
    </Drawer>
  );
}

function Suggestions({ people, onPreview }: { people: { name: string; email: string }[]; onPreview: (name: string) => void }) {
  if (people.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <span className="text-[13px] text-ink-mute">Suggested</span>
      {people.map((p) => (
        <button
          key={p.email}
          type="button"
          onClick={() => onPreview(p.name)}
          title={p.email}
          aria-label={`Preview example contact ${p.name}`}
          className="inline-flex h-9 items-center gap-1.5 rounded-ctl bg-inset px-3.5 text-[13px] font-medium text-ink transition-colors hover:bg-signal-dim"
        >
          <Plus aria-hidden="true" className="h-3.5 w-3.5 text-ink-mute" />
          {p.name}
        </button>
      ))}
      <ExampleDataChip label={access.suggestions.info.label} />
    </div>
  );
}
