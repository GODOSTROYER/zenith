"use client";
/**
 * 43 Production approvals, state 1 — the approver's page.
 *
 * Real: pending requests (`GET /api/workspace/approvals`), the roster and roles
 * (`GET /api/workspace/sharing`), the Production word (role + environment
 * policy), and a read-only preview of what a selected role may do, based on
 * the current action catalog and environment. Approving stays on deploy detail.
 */
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { ChevronRight, Eye, FileText, Pencil, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TimeAgo } from "@/components/ui/time-ago";
import { Tooltip } from "@/components/ui/tooltip";
import { PageLayout, TwoColumn } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { MemberIdentity } from "@/components/screens/member-identity";
import { GimbalNote } from "@/components/screens/gimbal-note";
import { ErrorNote } from "@/components/screens/action-confirm";
import { useShell } from "@/components/shell/shell-context";
import { useWorkspaceSharing } from "@/lib/client/team-access-sharing";
import { useWorkspaceApprovals } from "@/lib/client/team-access-approvals";
import { deploymentAccessFor, previewWorkspacePermissions, type PreviewAction } from "@/lib/view/workspace-permissions";
import { memberRows, type MemberRow } from "@/lib/view/team-access-members";
import {
  approvalRowView,
  approvalsFootnote,
  canApprove,
  firstName,
  previewCandidate,
  previewEnvironment,
  type ApprovalRowView,
} from "@/lib/view/team-access-approvals";
import type { WorkspaceRole } from "@/lib/domain/roles";
import type { Environment } from "@/lib/domain/types";
import { AuditLogLink, LinkButton } from "./parts";

const memberHref = (id: string) => "/workspace/team?member=" + encodeURIComponent(id);
const WORKSPACE_WIDE = "Access is workspace-wide today";

export function ApprovalsScreen() {
  const { boot, catalog, error: bootError, refresh: refreshBoot } = useShell();
  const workspaceId = boot?.workspace.id;
  const approvals = useWorkspaceApprovals(workspaceId);
  const sharing = useWorkspaceSharing(workspaceId);
  const role: WorkspaceRole | null = boot?.role ?? sharing.data?.role ?? null;
  const environments = useMemo(() => boot?.environments ?? [], [boot?.environments]);

  const rows = useMemo(
    () => (sharing.data ? memberRows(sharing.data, { viewerId: boot?.user?.id ?? null, environments }) : undefined),
    [sharing.data, boot?.user?.id, environments]
  );

  return (
    <PageLayout width="document">
      <PageHeader
        back={{ href: "/workspace/team", label: "Team & access" }}
        secondaryActions={<AuditLogLink />}
        title="Production approvals"
        meta="Owners and admins can approve a deployment. Approval applies to one draft."
      />
      {bootError && !boot ? (
        <div className="flex flex-col items-start gap-3">
          <ErrorNote error={bootError} />
          <Button onClick={refreshBoot}>Try again</Button>
        </div>
      ) : (
        <TwoColumn
          asideLabel="Who can deploy"
          main={
            <div className="flex flex-col gap-8">
              <RequestsSection
                loading={!boot || (approvals.loading && !approvals.data)}
                error={approvals.data ? undefined : approvals.error}
                retry={approvals.refresh}
                rows={approvals.data?.requests.map((r) => approvalRowView(r, role))}
                approver={canApprove(role)}
              />
              <TestAccessCard
                rows={rows}
                loading={!boot || (sharing.loading && !sharing.data)}
                canEdit={!!sharing.data?.canManageMembers}
                environments={environments}
              />
              <GimbalNote>Gimbal follows the permissions of the person who asks it to deploy.</GimbalNote>
            </div>
          }
          aside={
            <WhoCanDeploy
              rows={rows}
              loading={!boot || (sharing.loading && !sharing.data)}
              error={sharing.data ? undefined : sharing.error}
              retry={sharing.refresh}
              footnote={approvalsFootnote(environments)}
              environment={previewEnvironment(environments)}
              catalog={catalog}
            />
          }
        />
      )}
    </PageLayout>
  );
}

/* --------------------------------- requests --------------------------------- */

function SectionTitle({ id, icon, title, action }: { id: string; icon?: ReactNode; title: string; action?: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-3 border-b border-line pb-3">
      <h2 id={id} className="flex items-center gap-2.5 text-[18px] font-semibold leading-7 text-ink">
        {icon}
        {title}
      </h2>
      {action}
    </div>
  );
}

function RequestsSection({
  loading,
  error,
  retry,
  rows,
  approver,
}: {
  loading: boolean;
  error: unknown;
  retry: () => void;
  rows: ApprovalRowView[] | undefined;
  approver: boolean;
}) {
  return (
    <section aria-labelledby="approvals-requests">
      <SectionTitle
        id="approvals-requests"
        title="Requests"
        icon={<FileText aria-hidden="true" className="h-[18px] w-[18px] text-ink-mute" strokeWidth={1.75} />}
      />
      {error ? (
        <div className="flex flex-col items-start gap-3 py-5">
          <ErrorNote error={error} />
          <Button size="sm" onClick={retry}>
            Try again
          </Button>
        </div>
      ) : loading || !rows ? (
        <div aria-busy="true" aria-label="Loading requests" className="flex flex-col gap-2 border-b border-line py-5">
          <Skeleton width="45%" height={18} />
          <Skeleton width="80%" />
        </div>
      ) : rows.length === 0 ? (
        <div className="border-b border-line py-5">
          <p className="text-[16px] font-semibold leading-6 text-ink">No deployment requests</p>
          <p className="mt-1 text-[14px] leading-6 text-ink-mute">
            When a developer submits a draft, you’ll see the change and its monthly cost here.
          </p>
        </div>
      ) : (
        <>
          <ul aria-label="Pending requests">
            {rows.map((row) => (
              <RequestRow key={row.key} row={row} />
            ))}
          </ul>
          {!approver && (
            <p className="mt-3 text-[13px] leading-5 text-ink-mute">
              Only owners and admins can approve. You can open a request to follow it.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function RequestRow({ row }: { row: ApprovalRowView }) {
  return (
    <li className="flex flex-col gap-3 border-b border-line py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p className="truncate text-[15px] font-semibold leading-6 text-ink" title={row.title}>
          {row.title}
        </p>
        <p className="mt-0.5 flex flex-wrap gap-x-1.5 text-[13.5px] leading-5 text-ink-mute">
          <span>{row.where}</span>
          {row.revision && (
            <>
              <span aria-hidden="true">·</span>
              <span>{row.revision}</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span>{row.requester}</span>
          <span aria-hidden="true">·</span>
          <TimeAgo iso={row.createdAt} />
        </p>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-4 sm:justify-end">
        <span className="text-[14px] font-medium text-ink tnum">{row.cost}</span>
        <LinkButton href={row.href} size="sm" variant={row.actionLabel === "Review" ? "primary" : "quiet"}>
          {row.actionLabel}
          <span className="sr-only">{`: ${row.title}`}</span>
        </LinkButton>
      </div>
    </li>
  );
}

/* ------------------------------ test access card ----------------------------- */

function TestAccessCard({
  rows,
  loading,
  canEdit,
  environments,
}: {
  rows: MemberRow[] | undefined;
  loading: boolean;
  canEdit: boolean;
  environments: readonly Environment[];
}) {
  const targetMember = useSearchParams()?.get("member");
  const [open, setOpen] = useState(Boolean(targetMember));
  const candidate = rows ? (targetMember ? rows.find(row => row.member.id === targetMember) : previewCandidate(rows)) : null;
  const env = previewEnvironment(environments);

  return (
    <section aria-labelledby="approvals-test" className="rounded-card border border-line bg-bg2 p-5 sm:p-6">
      <h2 id="approvals-test" className="flex items-center gap-2.5 text-[18px] font-semibold leading-7 text-ink">
        <ShieldCheck aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={1.75} />
        Test deployment access
      </h2>
      {loading ? (
        <div className="mt-3 flex flex-col gap-2" aria-busy="true" aria-label="Loading teammates">
          <Skeleton width="90%" />
          <Skeleton width="60%" />
        </div>
      ) : candidate ? (
        <>
          <p className="mt-2 text-[14px] leading-6 text-ink-mute">
            See what {candidate.member.name} can do with the current draft. Their workspace role and each
            environment’s approval setting decide whether they can deploy or request approval.
          </p>
          <div className="mt-5 flex flex-wrap gap-2.5">
            <Button variant="primary" size="lg" icon={<Eye className="h-4 w-4" />} onClick={() => setOpen(true)}>
              Preview as {firstName(candidate.member.name)}
            </Button>
            <LinkButton href={memberHref(candidate.member.id)} size="lg" icon={<Pencil />}>
              {canEdit ? "Edit access" : "View access"}
            </LinkButton>
          </div>
          <Drawer
            open={open}
            onClose={() => setOpen(false)}
            title={`Preview as ${candidate.member.name}`}
            description="A read-only preview. Nothing is switched or changed."
            footer={
              <div className="flex justify-end gap-2">
                <Button onClick={() => setOpen(false)}>Close</Button>
                <LinkButton href={memberHref(candidate.member.id)}>{canEdit ? "Edit access" : "View access"}</LinkButton>
              </div>
            }
          >
            <PreviewBody row={candidate} env={env} />
          </Drawer>
        </>
      ) : (
        <>
          <p className="mt-2 text-[14px] leading-6 text-ink-mute">
            Invite a teammate to see what they can do with the current draft before they deploy.
          </p>
          <div className="mt-5 flex flex-wrap gap-2.5">
            <LinkButton href="/workspace/team" size="lg">
              Manage team
            </LinkButton>
          </div>
        </>
      )}
    </section>
  );
}

const OUTCOME: Record<PreviewAction["outcome"], { tone: "ok" | "warn" | "idle"; word: string }> = {
  allowed: { tone: "ok", word: "Allowed" },
  needs_approval: { tone: "warn", word: "Needs approval" },
  refused: { tone: "idle", word: "Not allowed" },
};

function PreviewBody({
  row,
  env,
}: {
  row: MemberRow;
  env: Environment | undefined;
}) {
  const { boot, catalog } = useShell();
  const project = boot?.projects.find((p) => p.id === env?.projectId);
  const preview = project ? previewWorkspacePermissions(row.role, env, catalog) : [];
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <MemberIdentity name={row.member.name} email={row.member.email} detail={`${row.roleLabel} · ${row.production}`} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13.5px] text-ink-mute">
          {project && env ? `${project.name} / ${env.name}` : "No environment yet"}
        </p>
      </div>
      {preview.length === 0 ? (
        <p className="text-sm text-ink-mute">No environment policy is available to preview.</p>
      ) : (
        <ul className="flex flex-col">
          {preview.map((a) => (
            <li key={a.actionId} className="flex items-start justify-between gap-4 border-b border-line py-3 last:border-b-0">
              <div className="min-w-0">
                <p className="text-[14px] font-medium text-ink">{a.label}</p>
                <p className="mt-0.5 text-[13px] leading-5 text-ink-mute">{a.reason}</p>
              </div>
              <StatusBadge tone={OUTCOME[a.outcome].tone}>{OUTCOME[a.outcome].word}</StatusBadge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ------------------------------- who can deploy ------------------------------ */

function WhoCanDeploy({
  rows,
  loading,
  error,
  retry,
  footnote,
  environment,
  catalog,
}: {
  rows: MemberRow[] | undefined;
  loading: boolean;
  error: unknown;
  retry: () => void;
  footnote: string;
  environment: Environment | undefined;
  catalog: Parameters<typeof deploymentAccessFor>[2];
}) {
  const accessLabel = (row: MemberRow): string => {
    if (!environment) return "No environment";
    const access = deploymentAccessFor(row.role, environment, catalog);
    if (access.approve && access.deploy === "needs_approval") return "Request or approve";
    if (access.deploy === "needs_approval") return "Request approval";
    if (access.deploy === "allowed") return "Can deploy";
    return "View only";
  };
  return (
    <section aria-labelledby="approvals-roster">
      <SectionTitle
        id="approvals-roster"
        title="Who can deploy"
        action={
          <Link href="/workspace/team" className="text-[14px] font-semibold text-signal-text underline-offset-4 hover:underline">
            Manage team
          </Link>
        }
      />
      {environment && <p className="pt-2 text-[13px] text-ink-mute">For {environment.name}. Who may approve a specific request depends on its requester.</p>}
      {error ? (
        <div className="flex flex-col items-start gap-3 py-5">
          <ErrorNote error={error} />
          <Button size="sm" onClick={retry}>
            Try again
          </Button>
        </div>
      ) : loading || !rows ? (
        <div aria-busy="true" aria-label="Loading teammates">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 border-b border-line py-4">
              <Skeleton width={34} height={34} round />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton width="40%" />
                <Skeleton width="25%" />
              </div>
            </div>
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="border-b border-line py-5 text-[14px] leading-6 text-ink-mute">
          No teammates yet. Invite people from Team &amp; access to share deploys and approvals.
        </p>
      ) : (
        <ul aria-label="Members">
          {rows.map((row) => (
            <li key={row.member.id}>
              <Link
                href={memberHref(row.member.id)}
                aria-label={`${row.member.name}, ${row.roleLabel}, ${accessLabel(row)}`}
                className="grid grid-cols-[minmax(0,1fr)_minmax(0,9rem)_auto] items-center gap-x-4 border-b border-line py-3.5 transition-colors duration-[var(--dur-fast)] hover:bg-inset sm:min-h-[72px]"
              >
                <MemberIdentity
                  size="sm"
                  name={row.member.name}
                  you={row.you}
                  detail={
                    <Tooltip label={WORKSPACE_WIDE}>
                      <span>All projects</span>
                    </Tooltip>
                  }
                />
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-medium leading-5 text-ink">{row.roleLabel}</span>
                  <span className="block text-[13px] leading-5 text-ink-mute">{accessLabel(row)}</span>
                </span>
                <ChevronRight aria-hidden="true" className="h-4 w-4 text-ink-mute" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-[13.5px] leading-6 text-ink-mute">{footnote}</p>
    </section>
  );
}
