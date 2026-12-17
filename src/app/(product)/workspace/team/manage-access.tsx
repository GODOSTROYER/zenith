"use client";

import { useState } from "react";
import { Eye, Link2, ShieldCheck, Trash2 } from "lucide-react";
import { Drawer } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { MemberIdentity } from "@/components/screens/member-identity";
import { GimbalNote } from "@/components/screens/gimbal-note";
import { ErrorNote } from "@/components/screens/action-confirm";
import { useStubAction } from "@/components/screens/use-stub";
import { TeamRolePicker } from "@/components/workspace/team-role-picker";
import { TeamDeployAccess } from "@/components/workspace/team-deploy-access";
import { changeRole, copyText, inviteLink, removeMember, renewInvite, revokeInvite, type SharingPayload } from "@/lib/client/team-access-sharing";
import type { Environment } from "@/lib/domain/types";
import type { WorkspaceRole } from "@/lib/domain/roles";
import { access } from "@/lib/stubs/access";
import type { MemberRow, InviteRow } from "@/lib/view/team-access-members";
import { LinkButton } from "../approvals/parts";

export function ManageAccessSheet({row, data, environments, projectId, close, refresh}:{row:MemberRow;data:SharingPayload;environments:Environment[];projectId:string;close:()=>void;refresh:()=>void}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState<"project" | "workspace" | null>(null);
  const revoke = useStubAction(access.revokeProject);
  const lock = row.isOwner ? "Transfer ownership in General before changing the owner’s role." : !row.canManage ? "You do not have permission to change this role." : undefined;
  const write = async (role:WorkspaceRole) => {
    if (busy || lock || role === row.role) return;
    setBusy(true); setError(undefined); setNotice("");
    try { await changeRole(data.workspace.id,row.member.id,role); refresh(); setNotice("Workspace role updated."); }
    catch(cause){ setError(cause); } finally { setBusy(false); }
  };
  const removeFromWorkspace = async () => {
    if (busy || lock || row.you || confirm !== "workspace") return;
    setBusy(true); setError(undefined);
    try { await removeMember(data.workspace.id, row.member.id); refresh(); close(); }
    catch (cause) { setError(cause); } finally { setBusy(false); }
  };
  return <Drawer open onClose={close} title="Manage access" width={488}
    actions={<LinkButton href="/workspace/approvals" size="sm" icon={<ShieldCheck className="size-4"/>}>Approvals</LinkButton>}
    footer={<Button block onClick={close}>Done</Button>}>
    <div className="space-y-5">
      <MemberIdentity name={row.member.name} email={row.member.email} you={row.you}/>
      <div className="flex justify-between gap-4 border-y border-line py-3 text-sm"><strong>All projects</strong><span className="text-ink-mute">{row.roleLabel} · {row.production}</span></div>
      <TeamRolePicker value={row.role} environments={environments} onChange={write} canGrantAdmin={data.canManageAdmins} readOnlyReason={busy ? "Saving the workspace role…" : lock}/>
      {lock && <p className="text-sm text-ink-mute">{lock}</p>}
      {error ? <ErrorNote error={error}/> : null}{notice && <p role="status" className="text-sm text-ink-mute">{notice}</p>}
      <TeamDeployAccess role={row.role} memberId={row.member.id} projectId={projectId} workspaceId={data.workspace.id} environments={environments} readOnlyReason={lock}/>
      <LinkButton href={"/workspace/approvals?member="+encodeURIComponent(row.member.id)} icon={<Eye className="size-4"/>}>Preview as {row.member.name.split(" ")[0]}</LinkButton>
      <GimbalNote>Gimbal follows the same permissions.</GimbalNote>
      {!lock && (confirm === "project" ? (
        <div className="rounded-card border border-line p-4 text-sm">
          <p>Project-level access is not available yet. Workspace membership will not change.</p>
          <div className="mt-3 flex gap-2">
            <Button onClick={() => setConfirm(null)}>Cancel</Button>
            <Button onClick={async () => { await revoke.run({workspaceId:data.workspace.id, memberId:row.member.id, projectId}); setConfirm(null); }}>Check project access</Button>
          </div>
        </div>
      ) : confirm === "workspace" ? (
        <div className="rounded-card border border-line p-4 text-sm">
          <p>Remove <strong>{row.member.name}</strong> from <strong>{data.workspace.name}</strong>? They will lose access to every project, and their pending invitation links will stop working.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button disabled={busy} disabledReason="Removing member…" onClick={() => setConfirm(null)}>Keep member</Button>
            <Button variant="danger" busy={busy} onClick={removeFromWorkspace}>Confirm workspace removal</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {projectId && <Button variant="ghost" onClick={() => setConfirm("project")}>Remove project access</Button>}
          {!row.you && <Button variant="ghost" icon={<Trash2 className="size-4"/>} onClick={() => setConfirm("workspace")}>Remove from workspace</Button>}
        </div>
      ))}
    </div>
  </Drawer>;
}

export function PendingAccessSheet({row,workspaceId,close,refresh}:{row:InviteRow;workspaceId:string;close:()=>void;refresh:()=>void}) {
  const [busy,setBusy]=useState(false), [confirm,setConfirm]=useState(false);
  const [copied,setCopied]=useState(false), [link,setLink]=useState(""), [error,setError]=useState<unknown>();
  const pick = async(kind:"copy"|"renew"|"revoke")=>{
    if(busy||!row.canManage)return;
    setBusy(true);setError(undefined);setCopied(false);
    try {
      if(kind==="revoke"){await revokeInvite(workspaceId,row.invite.id);refresh();close();return;}
      const url=kind==="renew"?(await renewInvite(workspaceId,row.invite.id)).inviteUrl:inviteLink(row.invite.id);
      setLink(url);setCopied(await copyText(url));if(kind==="renew")refresh();
    }catch(cause){setError(cause);}finally{setBusy(false);}
  };
  return <Drawer open onClose={close} title="Pending invitation" width={488} footer={<Button block onClick={close}>Done</Button>}>
    <div className="space-y-5"><MemberIdentity name={row.invite.email} email={row.invite.email}/>
      <p className="text-sm text-ink-mute">{row.roleLabel} · All projects · {row.expired?"Expired":"Awaiting acceptance"}</p>
      {row.canManage && <div className="flex flex-wrap gap-2">
        {!row.expired && <Button icon={<Link2 className="size-4"/>} disabled={busy} disabledReason="Please wait." onClick={()=>pick("copy")}>Copy invite link</Button>}
        <Button disabled={busy} disabledReason="Please wait." onClick={()=>pick("renew")}>Renew invitation</Button>
        <Button variant="ghost" disabled={busy} disabledReason="Please wait." onClick={()=>setConfirm(true)}>Revoke invitation</Button></div>}
      {confirm && <div className="rounded-card border border-line p-4"><p>This link will no longer grant workspace access.</p><div className="mt-3 flex gap-2"><Button onClick={()=>setConfirm(false)}>Keep invitation</Button><Button variant="danger" busy={busy} onClick={()=>pick("revoke")}>Confirm revocation</Button></div></div>}
      {link && <div role="status" className="text-sm">{copied?"Link copied.":"Copy this invitation link:"}<input aria-label="Invitation link" readOnly value={link} onFocus={e=>e.target.select()} className="mt-2 w-full rounded-ctl border border-line bg-bg2 px-3 py-2"/></div>}
      {error ? <ErrorNote error={error}/> : null}
    </div></Drawer>;
}
