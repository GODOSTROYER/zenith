/**
 * Approvals stubs — slice S2 (43 Production approvals), also used by S4
 * (49 Deployment readiness) and S10 (60 Simulation setup, release state).
 *
 * Approval itself is real: `deploy.apply` on an environment with
 * `approvalRequired` parks the deployment `awaiting_approval`, and
 * `deploy.approve` (admin, separation of duties) releases it. Missing: a
 * workspace-wide request list, a "who can deploy here" read, and a request verb
 * that never deploys by accident.
 */
import { readStub, writeStub } from "./define";
import { EXAMPLE_NOW, minutesAgo } from "./example";
import type { ActorRef, MemberRef } from "./shared";
import type { WorkspaceRole } from "@/lib/domain/roles";

export interface ApprovalRequest {
  id: string;
  /** the parked deployment (`status: "awaiting_approval"`), or an agent proposal id when `source` is "agent" */
  deploymentId: string;
  source: "deployment" | "agent";
  projectId: string;
  projectName: string;
  environmentId: string;
  environmentName: string;
  requester: ActorRef;
  /** draft title ("Add object storage") and subtitle ("Connect to the API") */
  title: string;
  subtitle?: string;
  /** revision the request would deploy */
  revisionNumber: number;
  currentMonthlyUsd: number;
  projectedMonthlyUsd: number;
  createdAt: string;
}

export interface Deployers {
  environmentId: string;
  /** environment policy `approvalRequired` */
  approvalRequired: boolean;
  /** members who may start a deployment here without approval ("Arnav B. can deploy to Production.") */
  canDeploy: MemberRef[];
  /** members who may approve a parked deployment (owners and admins) */
  canApprove: MemberRef[];
  /** what the signed-in person can do here */
  youCan: "deploy" | "request" | "none";
}

const list = readStub(
  {
    id: "approvals.list",
    kind: "read",
    summary:
      "Derivable today: every deployment awaiting approval across the workspace's projects (store query over deployments with status `awaiting_approval`), each with project, environment, requester, draft title, revision and current → projected monthly estimate; plus pending agent-control proposals as a second source. Newest first.",
    screens: ["43"],
    replaceWith: "GET /api/environments/[id]/deployments?status=awaiting_approval (per environment); agent proposals in /integrations",
    label: "Example request — not from this workspace",
  },
  (
    _workspaceId: string,
    opts: { status?: "pending" | "all"; projects?: { id: string; name: string }[]; now?: string } = {}
  ): ApprovalRequest[] => {
    const project = opts.projects?.[0] ?? { id: "atlas", name: "Atlas" };
    return [
      {
        id: `approval-${project.id}-3`,
        deploymentId: `dep-${project.id}-3`,
        source: "deployment",
        projectId: project.id,
        projectName: project.name,
        environmentId: `${project.id}-production`,
        environmentName: "Production",
        requester: { type: "user", name: "Maya Rao" },
        title: "Add object storage",
        subtitle: "Connect to the API",
        revisionNumber: 3,
        currentMonthlyUsd: 65,
        projectedMonthlyUsd: 71,
        createdAt: minutesAgo(opts.now ?? EXAMPLE_NOW, 6),
      },
    ];
  }
);

const deployers = readStub(
  {
    id: "approvals.deployers",
    kind: "read",
    summary:
      "Who can deploy to and approve for one environment: members whose role reaches `deploy.apply` without approval, members who can `deploy.approve` (admin, separation of duties), the environment's approvalRequired policy, and what the caller can do (deploy / request / none). Derivable today from GET /api/workspace/sharing + the environment policy. Aliases: release.deployers (49), approvals.eligibleApprovers (60).",
    screens: ["43", "49", "60"],
    replaceWith: "GET /api/workspace/sharing (members + roles) + Environment.policies.approvalRequired + deploy.approve requiredRole",
    label: "Example list — check Team & access for who can deploy",
  },
  (
    environmentId: string,
    opts: { members: (MemberRef & { role: WorkspaceRole })[]; viewerId?: string; approvalRequired?: boolean }
  ): Deployers => {
    const approvalRequired = opts.approvalRequired ?? true;
    const admins = opts.members.filter((m) => m.role === "admin");
    const editors = opts.members.filter((m) => m.role === "editor");
    const strip = ({ id, name, email }: MemberRef): MemberRef => ({ id, name, ...(email ? { email } : {}) });
    const me = opts.members.find((m) => m.id === opts.viewerId);
    return {
      environmentId,
      approvalRequired,
      canDeploy: (approvalRequired ? admins : [...admins, ...editors]).map(strip),
      canApprove: admins.map(strip),
      youCan: !me || me.role === "viewer" ? "none" : me.role === "admin" || !approvalRequired ? "deploy" : "request",
    };
  }
);

const request = writeStub<[projectId: string, environmentId: string, input: { message?: string }]>({
  id: "approvals.request",
  kind: "write",
  summary:
    "Ask for approval to deploy the draft to an environment that requires it: snapshot the revision and park a deployment `awaiting_approval` ({ deploymentId, status }). Must refuse on an environment without an approval policy instead of deploying immediately (today `deploy.apply` does both). Alias: release.requestApproval (49).",
  screens: ["43", "49"],
  replaceWith: "deploy.apply (src/lib/actions/defs/deploy.ts) on an environment with policies.approvalRequired",
  label: "Requesting approval on its own isn't available yet — deploying to Production starts the request",
});

export const approvals = { list, deployers, request } as const;
