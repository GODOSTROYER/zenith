"use client";

import { useMemo, useState } from "react";
import { Plus, Search, ShieldCheck } from "lucide-react";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { ErrorNote } from "@/components/screens/action-confirm";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useWorkspaceMemberActivity, useWorkspaceSharing } from "@/lib/client/team-access-sharing";
import { memberRows, memberCount, matchesTeammate, pendingInviteRows, pendingCount } from "@/lib/view/team-access-members";
import { AuditLogLink, LinkButton } from "../approvals/parts";
import { InviteSheet } from "./invite-sheet";
import { ManageAccessSheet, PendingAccessSheet } from "./manage-access";
import { TeamMembers, TeamMembersSkeleton } from "./team-members";
import { useTeamSheet } from "./team-url";

export function TeamAccessScreen() {
  const { boot, error: bootError, refresh: refreshBoot } = useShell();
  const { data, error, refresh } = useWorkspaceSharing(boot?.workspace.id);
  const [search, setSearch] = useState("");
  const [now] = useState(() => Date.now());
  const { sheet, open, close, project: requestedProject, setProject } = useTeamSheet();
  const project = boot?.projects.find(p => p.slug === requestedProject || p.id === requestedProject)?.id ?? "";
  const rows = useMemo(() => data ? memberRows(data, { viewerId: boot?.user?.id, environments: boot?.environments ?? [] }) : [], [data, boot]);
  const invites = useMemo(() => data ? pendingInviteRows(data, now) : [], [data, now]);
  const activity = useWorkspaceMemberActivity(boot?.workspace.id);
  const visible = rows.filter(r => matchesTeammate(search,r.member));
  const pending = invites.filter(r => matchesTeammate(search,r.invite));
  const member = sheet?.kind === "member" ? rows.find(r => r.member.id === sheet.id) : undefined;
  const invite = sheet?.kind === "pending" ? invites.find(r => r.invite.id === sheet.id) : undefined;
  const reload = () => { refresh(); refreshBoot(); activity.refresh(); };
  const unavailable = sheet?.kind === "member" && !member || sheet?.kind === "pending" && !invite;
  return <PageLayout width="document">
    <PageHeader back={{href:"/workspace",label:"Settings"}} title="Team & access"
      secondaryActions={<><AuditLogLink/><LinkButton href="/workspace/approvals" icon={<ShieldCheck className="size-4"/>}>Approvals</LinkButton></>}
      meta={data ? ["Workspace",memberCount(rows.length),data.canManageMembers ? pendingCount(invites.length) : null] : "Workspace"}
      actions={<Button variant="primary" icon={<Plus className="size-4"/>} disabled={!!bootError||!data?.canManageMembers}
        disabledReason="Only workspace admins and the owner can invite teammates." onClick={() => open({kind:"invite"})}>Invite teammates</Button>}/>
    <div className="mb-5 flex flex-wrap items-center gap-2.5">
      <Input aria-label="Find a teammate" placeholder="Find a teammate" value={search} onChange={e=>setSearch(e.target.value)} prefix={<Search aria-hidden="true" className="size-4"/>} className="w-full max-w-80"/>
      <div className="w-44"><Select aria-label="Filter by project" value={project} onChange={e=>setProject(e.target.value)} options={[{value:"",label:"All projects"},...(boot?.projects ?? []).map(p=>({value:p.id,label:p.name}))]}/></div>
    </div>
    {project && <p className="mb-4 text-sm text-ink-mute">Access is workspace-wide today. All members can open this project.</p>}
    {bootError || error && !data ? <div><ErrorNote error={error ?? bootError}/><Button onClick={reload}>Try again</Button></div>
      : !data || !boot ? <TeamMembersSkeleton/> : <>
        <TeamMembers rows={visible} invites={pending} showInvites={data.canManageMembers} activity={activity.data} activityLoading={activity.loading} now={now} onOpen={open}
          emptyMembers={<div className="py-8 text-sm text-ink-mute">{search ? "No teammates match your search." : "No members yet."}</div>}/>
        {sheet?.kind === "invite" && data.canManageMembers && <InviteSheet open data={data} projects={boot.projects} environments={boot.environments} onClose={close} onCreated={reload}/>}
        {member && <ManageAccessSheet key={member.member.id} row={member} data={data} environments={boot.environments} projectId={project} close={close} refresh={reload}/>}
        {invite && data.canManageMembers && <PendingAccessSheet key={invite.invite.id} row={invite} workspaceId={data.workspace.id} close={close} refresh={reload}/>}
        {(unavailable || sheet?.kind==="invite"&&!data.canManageMembers) && <div role="status" className="mt-6 rounded-card border border-line p-4">That access record is unavailable. <Button variant="link" onClick={close}>Back to members</Button></div>}
        {activity.error && <p className="mt-4 text-sm text-ink-mute">Member activity couldn’t be read. <Button variant="link" onClick={activity.refresh}>Try again</Button></p>}
      </>}
  </PageLayout>;
}
