import { describe, expect, it } from "vitest";
import type { Member } from "@/lib/domain/types";
import {
  envClassAccess,
  matchesTeammate,
  memberCount,
  memberRows,
  pendingInviteRows,
  productionLabel,
  roleDescription,
  type SharingPayload,
} from "@/lib/view/team-access-members";

const ws = { id: "ws", name: "Kepler Labs", slug: "kepler", createdAt: "2026-01-01T00:00:00Z", ownerId: "arnav" };
const m = (id: string, name: string, role: Member["role"]): Member => ({ id, workspaceId: "ws", name, email: `${id}@kepler.example`, role });
const members = [m("sam", "Sam Lee", "viewer"), m("maya", "Maya Rao", "editor"), m("leah", "Leah Chen", "admin"), m("arnav", "Arnav B.", "admin")];
const env = (id: string, cls: "sandbox" | "staging" | "production", approvalRequired: boolean) => ({ id, name: id, class: cls, projectId: "p", policies: { approvalRequired } });
const envs = [env("stg", "staging", false), env("prod", "production", true)];

function payload(over: Partial<SharingPayload> = {}): SharingPayload {
  return { workspace: ws, members, invites: [], role: "admin", isOwner: true, canManageMembers: true, canManageAdmins: true, ...over };
}

describe("team access view model", () => {
  it("orders owner, admins, developers, viewers and labels them as drawn", () => {
    const rows = memberRows(payload(), { viewerId: "arnav", environments: envs });
    expect(rows.map((r) => [r.member.name, r.roleLabel, r.production, r.you])).toEqual([
      ["Arnav B.", "Owner", "Can approve", true],
      ["Leah Chen", "Admin", "Can approve", false],
      ["Maya Rao", "Developer", "Needs approval", false],
      ["Sam Lee", "Viewer", "View only", false],
    ]);
  });

  it("never lets anyone manage the owner, and only the owner manages admins", () => {
    const asOwner = memberRows(payload(), { environments: envs });
    expect(asOwner.find((r) => r.isOwner)?.canManage).toBe(false);
    expect(asOwner.find((r) => r.member.id === "leah")?.canManage).toBe(true);
    const asAdmin = memberRows(payload({ isOwner: false, canManageAdmins: false }), { environments: envs });
    expect(asAdmin.find((r) => r.member.id === "leah")?.canManage).toBe(false);
    expect(asAdmin.find((r) => r.member.id === "maya")?.canManage).toBe(true);
    const asViewer = memberRows(payload({ role: "viewer", isOwner: false, canManageMembers: false, canManageAdmins: false }), { environments: envs });
    expect(asViewer.every((r) => !r.canManage)).toBe(true);
  });

  it("derives Production from the production policy only", () => {
    expect(productionLabel("editor", [env("prod", "production", false)])).toBe("Can deploy");
    expect(productionLabel("editor", [])).toBe("Can deploy");
    expect(productionLabel("admin", envs)).toBe("Can approve");
    expect(roleDescription("editor", [])).toMatch(/doesn't require approval/);
    expect(roleDescription("editor", envs)).toBe("Can deploy to Preview and Staging. Production changes need approval.");
  });

  it("lists per-class access in Preview, Staging, Production order", () => {
    expect(envClassAccess("editor", envs).map((r) => [r.label, r.access])).toEqual([
      ["Preview", "Can deploy"],
      ["Staging", "Can deploy"],
      ["Production", "Needs approval"],
    ]);
  });

  it("keeps only live invitations and marks expired ones", () => {
    const now = Date.parse("2026-12-16T00:00:00Z");
    const invites = [
      { id: "a", workspaceId: "ws", email: "a@x", role: "viewer" as const, createdBy: "arnav", createdAt: "2026-12-10T00:00:00Z", expiresAt: "2026-12-17T00:00:00Z" },
      { id: "b", workspaceId: "ws", email: "b@x", role: "admin" as const, createdBy: "arnav", createdAt: "2026-12-01T00:00:00Z", expiresAt: "2026-12-08T00:00:00Z" },
      { id: "c", workspaceId: "ws", email: "c@x", role: "viewer" as const, createdBy: "arnav", createdAt: "2026-12-11T00:00:00Z", acceptedAt: "2026-12-12T00:00:00Z" },
    ];
    const rows = pendingInviteRows(payload({ invites, canManageAdmins: false }), now);
    expect(rows.map((r) => [r.invite.id, r.expired, r.canManage, r.roleLabel])).toEqual([
      ["a", false, true, "Viewer"],
      ["b", true, false, "Admin"],
    ]);
  });

  it("finds teammates by name or email", () => {
    expect(matchesTeammate("rao", { name: "Maya Rao", email: "maya@x" })).toBe(true);
    expect(matchesTeammate("MAYA@", { email: "maya@x" })).toBe(true);
    expect(matchesTeammate("zed", { name: "Maya Rao", email: "maya@x" })).toBe(false);
    expect(memberCount(1)).toBe("1 member");
  });
});
