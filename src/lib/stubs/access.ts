/**
 * Access stubs — slice S2 (30 Team & access, 31 Invite, 32 Manage access,
 * 43 Production approvals, Share project sheet).
 *
 * Membership is workspace-wide and approval is a per-environment policy
 * (`policies.approvalRequired`) — docs/workspace-sharing.md, PLAN D5. Project
 * grants, per-person environment access, suggestions and a permission preview
 * have no backend. The role label and the derived "Production" word are pure
 * selectors (`src/lib/view`), not stubs.
 */
import type { EnvironmentClass } from "@/lib/domain/types";
import type { WorkspaceRole } from "@/lib/domain/roles";
import { readStub, writeStub } from "./define";
import { nameKey, seeded } from "./example";
import type { MemberRef } from "./shared";

/** What one person may do in one environment: "Can deploy" / "Needs approval" / "View only". */
export type EnvAccessMode = "deploy" | "approval" | "view";

export interface ProjectGrant {
  memberId: string;
  /** "all" = every project in the workspace (the only state that exists today) */
  projectIds: "all" | string[];
}

export interface EnvAccessRow {
  environmentId: string;
  environmentName: string;
  envClass: EnvironmentClass;
  mode: EnvAccessMode;
}

export interface InviteSuggestion {
  name: string;
  email: string;
  /** set when the person is already a workspace member (Share project: grant instead of invite) */
  memberId?: string;
}

export interface SimulatedAction {
  actionId: string;
  /** plain label: "Deploy to Production", "Edit a service" */
  label: string;
  outcome: "allowed" | "needs_approval" | "refused";
  reason: string;
}

export interface AccessPreview {
  memberId: string;
  projectId: string;
  environmentId: string;
  actions: SimulatedAction[];
}

export interface InviteInput {
  workspaceId: string;
  emails: string[];
  role: WorkspaceRole;
  projectIds: "all" | string[];
  envAccess: Partial<Record<EnvironmentClass, EnvAccessMode>>;
}

/** The design's Kepler Labs roster: who sees which project (30). */
const DESIGN_GRANTS: Record<string, "all" | string[]> = {
  arnavb: "all",
  leahchen: "all",
  mayarao: ["atlas"],
  samlee: ["orbit"],
};

const projectGrants = readStub(
  {
    id: "access.projectGrants",
    kind: "read",
    summary:
      "Per-member project access for a workspace: for each member, \"all\" or the list of project ids they may open. Needs a project-membership model (grant table + enforcement in requireWorkspace/runAction); today every member sees every project.",
    screens: ["30", "32", "Share"],
    replaceWith: "none — membership is workspace-wide (GET /api/workspace/sharing, src/lib/server/workspace-sharing.ts)",
    label: "Access is workspace-wide today",
  },
  (workspaceId: string, opts: { members: MemberRef[]; projects: { id: string; name: string }[] }): ProjectGrant[] =>
    opts.members.map((m, i) => {
      const design = DESIGN_GRANTS[nameKey(m.name)];
      if (design === "all" || (design === undefined && i === 0)) return { memberId: m.id, projectIds: "all" };
      const named = (design ?? []).flatMap((key) => opts.projects.filter((p) => nameKey(p.name) === key).map((p) => p.id));
      if (named.length > 0) return { memberId: m.id, projectIds: named };
      const r = seeded("access.projectGrants", workspaceId, m.id);
      return { memberId: m.id, projectIds: opts.projects.length > 0 ? [r.pick(opts.projects).id] : "all" };
    })
);

const envAccess = readStub(
  {
    id: "access.envAccess",
    kind: "read",
    summary:
      "Per-person deploy access for each environment of a project (deploy / needs approval / view only). Needs per-member environment grants; today it can only be derived from the workspace role and each environment's `approvalRequired` policy (a pure selector).",
    screens: ["31", "32"],
    replaceWith: "derived: role (src/lib/domain/roles.ts) + Environment.policies.approvalRequired; edited per environment by env.updatePolicies",
    label: "Derived from role and environment settings — per-person access isn't stored yet",
  },
  (
    _workspaceId: string,
    _memberId: string,
    _projectId: string,
    opts: { role: WorkspaceRole; environments: { id: string; name: string; class: EnvironmentClass }[] }
  ): EnvAccessRow[] =>
    opts.environments.map((e) => ({
      environmentId: e.id,
      environmentName: e.name,
      envClass: e.class,
      mode: opts.role === "viewer" ? "view" : opts.role === "admin" || e.class !== "production" ? "deploy" : "approval",
    }))
);

const suggestions = readStub(
  {
    id: "access.suggestions",
    kind: "read",
    summary:
      "People to suggest when inviting or sharing: workspace members who do not yet have access to the given project, then recent invitees. Never a contact directory. Needs project grants to mean anything.",
    screens: ["31", "Share"],
    replaceWith: "members of the workspace not on the project (needs access.projectGrants)",
    label: "Example people — suggestions need project access to exist",
  },
  (_workspaceId: string, _opts: { projectId?: string } = {}): InviteSuggestion[] => [
    { name: "Jules Park", email: "jules@kepler.example" },
    { name: "Imani Ali", email: "imani@kepler.example" },
  ]
);

const simulate = readStub(
  {
    id: "access.simulate",
    kind: "read",
    summary:
      "Read-only permission preview (\"Preview as Maya\"): for one member, project and environment, list the actions that matter (deploy, approve, edit services, change secrets, scale) with allowed / needs approval / refused and why. Computable from `roleShortfall`, each action's `requiredRole` and the environment policy. Never a session switch.",
    screens: ["32", "43"],
    replaceWith: "roleShortfall (src/lib/domain/roles.ts) + bootstrap.catalog requiredRole + env policies",
    label: "Example permission preview",
  },
  (
    _workspaceId: string,
    input: { memberId: string; projectId: string; environmentId: string; role: WorkspaceRole; approvalRequired: boolean }
  ): AccessPreview => {
    const editor = input.role !== "viewer";
    const admin = input.role === "admin";
    const deploy: SimulatedAction["outcome"] = !editor ? "refused" : input.approvalRequired && !admin ? "needs_approval" : "allowed";
    return {
      memberId: input.memberId,
      projectId: input.projectId,
      environmentId: input.environmentId,
      actions: [
        { actionId: "system.updateService", label: "Edit a service in the draft", outcome: editor ? "allowed" : "refused", reason: editor ? "Developers can change the draft." : "Viewers can inspect changes only." },
        { actionId: "deploy.apply", label: "Deploy the draft", outcome: deploy, reason: deploy === "needs_approval" ? "This environment needs an owner or admin to approve." : deploy === "allowed" ? "Allowed for this role." : "Viewers can't deploy." },
        { actionId: "deploy.approve", label: "Approve a deployment", outcome: admin ? "allowed" : "refused", reason: admin ? "Owners and admins can approve." : "Only owners and admins can approve." },
        { actionId: "system.setSecret", label: "Change a secret", outcome: editor ? "allowed" : "refused", reason: editor ? "Developers can set secrets." : "Viewers can't see or change secrets." },
        { actionId: "env.setBudget", label: "Change the environment budget", outcome: admin ? "allowed" : "refused", reason: admin ? "Admins manage budgets." : "Only admins manage budgets." },
      ],
    };
  }
);

const invite = writeStub<[input: InviteInput]>({
  id: "access.invite",
  kind: "write",
  summary:
    "Invite several people at once with a role scoped to chosen projects and per-environment deploy access; returns the invites and their links ({ invites, inviteUrls }). The workspace-wide, one-email invite exists (POST /api/workspace/invites); the project and environment scope does not. Zenith sends no email — links are copied.",
  screens: ["31", "Share"],
  replaceWith: "POST /api/workspace/invites (single email, workspace-wide)",
  label: "Inviting to one project isn't available yet — invitations are workspace-wide",
});

const setEnvAccess = writeStub<
  [input: { workspaceId: string; memberId: string; projectId: string; envClass: EnvironmentClass; mode: EnvAccessMode }]
>({
  id: "access.setEnvAccess",
  kind: "write",
  summary:
    "Store one person's deploy access for one environment class of a project (deploy / needs approval / view) and enforce it in runAction alongside the role and environment policy. A new authorization model — orchestrator decision (workspace map, open question 4).",
  screens: ["31", "32"],
  replaceWith: "env.updatePolicies (per environment, src/lib/actions/defs/env.ts)",
  label: "Per-person deploy access isn't available yet — set approval per environment",
});

const grantProject = writeStub<
  [input: { workspaceId: string; memberId: string; projectId: string; role: Exclude<WorkspaceRole, "admin"> }]
>({
  id: "access.grantProject",
  kind: "write",
  summary:
    "Give an existing member access to one project with a project role (viewer or developer). Needs the project-membership model behind access.projectGrants.",
  screens: ["Share"],
  replaceWith: "none — PATCH /api/workspace/members/:id changes the workspace role only",
  label: "Sharing one project isn't available yet — access is workspace-wide",
});

const revokeProject = writeStub<[input: { workspaceId: string; memberId: string; projectId: string }]>({
  id: "access.revokeProject",
  kind: "write",
  summary:
    "Remove one member's access to one project, keeping their workspace membership. Needs the project-membership model; today only whole-workspace removal exists.",
  screens: ["32"],
  replaceWith: "DELETE /api/workspace/members/:id (removes from the workspace)",
  label: "Removing access to one project isn't available yet",
});

export const access = {
  projectGrants,
  envAccess,
  suggestions,
  simulate,
  invite,
  setEnvAccess,
  grantProject,
  revokeProject,
} as const;
