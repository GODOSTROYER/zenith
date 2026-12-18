"use client";
/**
 * The member table of Team & access (30): Member / Role / Projects /
 * Production / Last active / chevron, then "Pending invitations". On phones
 * each row becomes a card as drawn (name, role on the right, email,
 * "All projects · Can approve").
 *
 * Real: members, role word, Production word, You, invitations.
 * Projects is the honest "All projects" — membership is workspace-wide
 * (workspace access policy). Last recorded activity is an audit time,
 * not online presence or a sign-in timestamp.
 */
import type { ReactNode } from "react";
import { ChevronRight, Info } from "lucide-react";
import type { InviteRow, MemberRow, WorkspaceMemberActivity } from "@/lib/view/team-access-members";
import { WORKSPACE_ACCESS_SCOPE } from "@/lib/domain/workspace-access-scope";
import { MemberIdentity } from "@/components/screens/member-identity";
import { Chip } from "@/components/ui/chip";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { cx } from "@/lib/format";
import type { TeamSheet } from "./team-url";
import { agoWord, expiryWord } from "./team-time";

/** What the Projects column says for everyone while membership is workspace-wide. */
export const ALL_PROJECTS = "All projects";
export const WORKSPACE_WIDE = WORKSPACE_ACCESS_SCOPE;

const COLS = (
  <colgroup>
    <col style={{ width: "34%" }} />
    <col style={{ width: "13.5%" }} />
    <col style={{ width: "15.5%" }} />
    <col style={{ width: "18.5%" }} />
    <col />
    <col style={{ width: 40 }} />
  </colgroup>
);

const CELL = "py-0 pr-4 align-middle text-[15px] text-ink";

function ChevronCell({ label, onOpen }: { label: string; onOpen: () => void }) {
  return (
    <td className="py-0 text-right align-middle">
      <button
        type="button"
        aria-label={label}
        onClick={(e) => {
          e.stopPropagation();
          onOpen();
        }}
        className="-mr-1.5 inline-flex h-8 w-8 items-center justify-center rounded-ctl text-ink-mute hover:bg-inset hover:text-ink [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
      >
        <ChevronRight aria-hidden="true" className="h-4 w-4" />
      </button>
    </td>
  );
}

function InviteProduction({ expired }: { expired: boolean }) {
  return expired ? <Chip tone="neutral">Expired</Chip> : <Chip tone="warn">Pending</Chip>;
}

export interface TeamMembersProps {
  rows: MemberRow[];
  invites: InviteRow[];
  /** whether invitations are visible to the viewer at all (owners and admins) */
  showInvites: boolean;
  activity?: WorkspaceMemberActivity;
  activityLoading: boolean;
  now: number;
  onOpen: (sheet: TeamSheet) => void;
  /** shown in place of the member rows (no match, nobody yet) */
  emptyMembers?: ReactNode;
}

export function TeamMembers({ rows, invites, showInvites, activity, activityLoading, now, onOpen, emptyMembers }: TeamMembersProps) {
  const activityNote = `Latest audited actions in the last ${activity?.days ?? 30} days; not account presence.${activity?.partial ? " Only the newest audit pages were checked." : ""}`;
  return (
    <>
      {/* desktop and tablet: the table as drawn */}
      <div className="hidden sm:block">
        <table className="w-full table-fixed border-collapse text-left">
          <caption className="sr-only">Workspace members</caption>
          {COLS}
          <thead>
            <tr className="border-b border-line text-[14px] text-ink-mute">
              <th scope="col" className="pb-3.5 pr-4 font-normal">Member</th>
              <th scope="col" className="pb-3.5 pr-4 font-normal">Role</th>
              <th scope="col" className="pb-3.5 pr-4 font-normal">
                <span className="inline-flex items-center gap-1.5">
                  Projects
                  <Tooltip label={`${WORKSPACE_WIDE}: every member can open every project.`}>
                    <span tabIndex={0} className="inline-flex rounded-full text-ink-faint hover:text-ink-mute">
                      <Info aria-hidden="true" className="h-3.5 w-3.5" />
                      <span className="sr-only">{WORKSPACE_WIDE}</span>
                    </span>
                  </Tooltip>
                </span>
              </th>
              <th scope="col" className="pb-3.5 pr-4 font-normal">Production</th>
              <th scope="col" className="pb-3.5 pr-4 font-normal">
                <span className="inline-flex flex-wrap items-center gap-2">
                  Last recorded activity
                  <Tooltip label={activityNote}><span tabIndex={0} className="inline-flex text-ink-faint"><Info aria-hidden="true" className="size-3.5"/><span className="sr-only">{activityNote}</span></span></Tooltip>
                </span>
              </th>
              <th scope="col" className="pb-3.5 font-normal">
                <span className="sr-only">Manage</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6}>{emptyMembers}</td>
              </tr>
            ) : (
              rows.map((row) => {
                const open = () => onOpen({ kind: "member", id: row.member.id });
                return (
                  <tr
                    key={row.member.id}
                    data-member={row.member.id}
                    onClick={open}
                    className="h-[78px] cursor-pointer border-b border-line transition-colors duration-[var(--dur-fast)] hover:bg-inset"
                  >
                    <td className={CELL}>
                      <MemberIdentity name={row.member.name} email={row.member.email} you={row.you} />
                    </td>
                    <td className={CELL}>{row.roleLabel}</td>
                    <td className={CELL}>{ALL_PROJECTS}</td>
                    <td className={CELL}>{row.production}</td>
                    <td className={cx(CELL, "text-[14px] text-ink-mute")}>
                      {!activity && activityLoading ? <Skeleton width={64} height={14} /> : (
                        <span title={activity?.latest[row.member.id] ?
                          new Date(activity.latest[row.member.id]!).toLocaleString() :
                          activity ? "No action found in the checked window" : "Activity unavailable"}>
                          {agoWord(activity?.latest[row.member.id], activity ? Date.parse(activity.checkedAt) : now)}
                        </span>
                      )}
                    </td>
                    <ChevronCell label={`Manage access for ${row.member.name}`} onOpen={open} />
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        {showInvites && invites.length > 0 && (
          <section aria-labelledby="pending-title" className="mt-11">
            <div className="flex items-baseline justify-between gap-4 border-b border-line pb-3.5">
              <h2 id="pending-title" className="text-[16px] font-semibold text-ink">
                Pending invitations
              </h2>
              <p className="text-[13px] text-ink-mute">Access starts when they accept</p>
            </div>
            <table className="w-full table-fixed border-collapse text-left">
              <caption className="sr-only">Pending invitations</caption>
              {COLS}
              <thead className="sr-only">
                <tr>
                  <th scope="col">Invited address</th>
                  <th scope="col">Role</th>
                  <th scope="col">Projects</th>
                  <th scope="col">Production</th>
                  <th scope="col">Sent</th>
                  <th scope="col">Manage</th>
                </tr>
              </thead>
              <tbody>
                {invites.map((row) => {
                  const open = () => onOpen({ kind: "pending", id: row.invite.id });
                  return (
                    <tr
                      key={row.invite.id}
                      data-invite={row.invite.id}
                      onClick={open}
                      className="h-[78px] cursor-pointer border-b border-line transition-colors duration-[var(--dur-fast)] hover:bg-inset"
                    >
                      <td className={CELL}>
                        <MemberIdentity name={row.invite.email} email={expiryWord(row.invite.expiresAt, now)} />
                      </td>
                      <td className={CELL}>{row.roleLabel}</td>
                      <td className={CELL}>{ALL_PROJECTS}</td>
                      <td className={CELL}>
                        <InviteProduction expired={row.expired} />
                      </td>
                      <td className={cx(CELL, "text-[14px] text-ink-mute")}>
                        <span className="sr-only">Sent </span>
                        {agoWord(row.invite.createdAt, now)}
                      </td>
                      <ChevronCell label={`Manage invitation for ${row.invite.email}`} onOpen={open} />
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}
      </div>

      {/* phone: cards as drawn */}
      <div className="sm:hidden">
        {rows.length === 0 ? (
          <div className="border-t border-line">{emptyMembers}</div>
        ) : (
          <ul className="border-t border-line" aria-label="Workspace members">
            {rows.map((row) => (
              <li key={row.member.id} className="border-b border-line">
                <PhoneCard
                  label={`Manage access for ${row.member.name}`}
                  onOpen={() => onOpen({ kind: "member", id: row.member.id })}
                  identity={
                    <MemberIdentity
                      name={row.member.name}
                      email={row.member.email}
                      you={row.you}
                      detail={`${ALL_PROJECTS} · ${row.production}`}
                    />
                  }
                  role={row.roleLabel}
                />
              </li>
            ))}
          </ul>
        )}
        {showInvites && invites.length > 0 && (
          <section aria-labelledby="pending-title-phone" className="mt-8">
            <div className="flex items-baseline justify-between gap-4 border-b border-line pb-3">
              <h2 id="pending-title-phone" className="text-[16px] font-semibold text-ink">
                Pending invitations
              </h2>
              <p className="text-[13px] text-ink-mute">No access yet</p>
            </div>
            <ul aria-label="Pending invitations">
              {invites.map((row) => (
                <li key={row.invite.id} className="border-b border-line">
                  <PhoneCard
                    label={`Manage invitation for ${row.invite.email}`}
                    onOpen={() => onOpen({ kind: "pending", id: row.invite.id })}
                    identity={
                      <MemberIdentity
                        name={row.invite.email}
                        detail={
                          <>
                            {ALL_PROJECTS} ·{" "}
                            <span className={row.expired ? "text-ink-mute" : "text-warn"}>
                              {row.expired ? "Expired" : "Pending"}
                            </span>
                          </>
                        }
                      />
                    }
                    role={row.roleLabel}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}

function PhoneCard({
  label,
  onOpen,
  identity,
  role,
}: {
  label: string;
  onOpen: () => void;
  identity: ReactNode;
  role: string;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      className="flex w-full items-center gap-3 py-4 text-left transition-colors hover:bg-inset"
    >
      <span className="min-w-0 flex-1">{identity}</span>
      <span className="flex shrink-0 items-center gap-2 self-stretch">
        <span className="self-start pt-0.5 text-[14px] font-medium text-ink">{role}</span>
        <ChevronRight aria-hidden="true" className="h-4 w-4 text-ink-mute" />
      </span>
    </button>
  );
}

/** Rows of grey bars while the roster loads. */
export function TeamMembersSkeleton() {
  return (
    <div role="status" aria-label="Loading teammates" className="border-t border-line">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex h-[78px] items-center gap-3.5 border-b border-line">
          <Skeleton width={38} height={38} round />
          <div className="flex-1 space-y-2">
            <Skeleton width={140} height={14} />
            <Skeleton width={190} height={12} />
          </div>
          <Skeleton width={80} height={14} className="hidden sm:block" />
          <Skeleton width={90} height={14} className="hidden sm:block" />
        </div>
      ))}
    </div>
  );
}
