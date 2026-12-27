/**
 * First service (04) and Review changes (04b), as pure view models.
 *
 * Reads only real payloads:
 *   - the caller's workspace role (`GET /api/bootstrap` `role`) against the
 *     roles the actions demand (`system.addResource` / `system.addService`
 *     editor, every GitHub App route admin, `deploy.apply` editor)
 *   - `GET /api/projects/:id` → `project.workingManifest`, `environments[]`,
 *     `revisions[]`, `changesets[envId]` (items, cost)
 *   - bootstrap `connections[]` and `providers[]` (display name, availability,
 *     regions) for Hosting and Region — never a fabricated cloud region
 *   - a `deploy.plan` ActionPlan (`blocked`, `requiresApproval`, `requiredRole`)
 */
import { roleReaches, type WorkspaceRole } from "@/lib/domain/roles";
import type { Changeset, Environment, Resource, Service } from "@/lib/domain/types";
import { groupChangeItems, type ChangeGroup } from "./changes";
import { estimateDelta } from "./cost";
import type { ManifestGraph } from "./manifest-shape";
import type { ServiceMarkKind } from "./mark-kinds";
import { imageRepository, serviceKind, technologyFromImage } from "./service-kind";

/* --------------------------------- 04 rows --------------------------------- */

export type FirstServiceOptionId = "github" | "postgres" | "supabase" | "docker";

export interface FirstServiceOption {
  id: FirstServiceOptionId;
  title: string;
  description: string;
  mark: ServiceMarkKind;
  /** the role the real path needs */
  requiredRole: WorkspaceRole;
  disabled: boolean;
  /** set exactly when `disabled` */
  disabledReason?: string;
}

const OPTIONS: Omit<FirstServiceOption, "disabled" | "disabledReason">[] = [
  { id: "github", title: "Import from GitHub", description: "Start with a repository", mark: "github", requiredRole: "admin" },
  { id: "postgres", title: "Add PostgreSQL", description: "Create a managed database", mark: "postgres", requiredRole: "editor" },
  { id: "supabase", title: "Connect Supabase", description: "Preview linking an existing database", mark: "supabase", requiredRole: "editor" },
  { id: "docker", title: "Use a Docker image", description: "Run an existing container", mark: "docker", requiredRole: "editor" },
];

/**
 * The four rows of 04, each disabled with a reason when the caller's role is
 * below what its real path needs. An unresolved role (`null`, first paint)
 * counts as allowed — the server refuses either way.
 */
export function firstServiceOptions(role: WorkspaceRole | null | undefined): FirstServiceOption[] {
  return OPTIONS.map((o) => {
    if (roleReaches(role, o.requiredRole)) return { ...o, disabled: false };
    const disabledReason =
      o.id === "github"
        ? "Ask a workspace admin to connect GitHub"
        : "Viewers can't change the draft. Ask a workspace admin for the Developer role.";
    return { ...o, disabled: true, disabledReason };
  });
}

/** `ghcr.io/acme/billing-api:1.4` → `billing-api`: the service name a Docker image suggests. */
export function serviceNameFromImage(image: string): string {
  const repo = imageRepository(image);
  const last = repo.split("/").filter(Boolean).pop() ?? "";
  const slug = last
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^[^a-z]+/, "")
    .slice(0, 31);
  return slug.length >= 2 ? slug : "";
}

/** A Docker image reference good enough to send: no spaces, a name, an optional tag/digest. */
export function isPlausibleImage(image: string): boolean {
  const v = image.trim();
  return v.length > 0 && !/\s/.test(v) && /^[a-z0-9]/i.test(v) && imageRepository(v).length > 0;
}

/* ------------------------------- 04b review -------------------------------- */

export interface ProviderLike {
  id: string;
  displayName: string;
  availability: "available" | "preview" | "planned";
  regions: { id: string; label: string }[];
}
export interface ConnectionLike {
  id: string;
  provider: string;
  label: string;
}

export interface ReviewLead {
  nodeId: string;
  nodeType: ChangeGroup["nodeType"];
  /** the node's own name ("web", "postgres") */
  name: string;
  /** role label: "Web service", "Database" */
  kindLabel: string;
  mark: ServiceMarkKind;
  /** "GitHub repository", "Docker image", "Managed PostgreSQL" */
  source: string;
  /** "+$8" etc. is rendered by the screen with `money()` */
  costDeltaUsd: number;
  /** "Add web", "Update api" */
  title: string;
  op: ChangeGroup["op"];
}

export interface ReviewCardModel {
  /** no change between the draft and this environment */
  empty: boolean;
  /** "First deployment to production" / "Next deployment to staging · running revision 3" */
  subtitle: string;
  firstDeployment: boolean;
  lead: ReviewLead | null;
  /** every other change, folded the way the design lists changes (bindings into their node) */
  others: ChangeGroup[];
  hosting: { label: string; providerId?: string; availability?: ProviderLike["availability"] } | null;
  /** provider region label, else the environment's own region id; null when unknown */
  region: string | null;
  currentUsd: number;
  afterUsd: number;
  deltaUsd: number;
  simulated: boolean;
  costLabel?: string;
}

const RESOURCE_TECH: Record<Resource["kind"], string> = {
  postgres: "PostgreSQL",
  redis: "Redis",
  object_store: "Object storage",
  queue: "Queue",
  email: "Email",
};

/** What a service or resource is built from, in the design's words. */
export function sourceDisplay(node: Service | Resource): string {
  if ("source" in node) {
    const s = node.source;
    if (s.type === "git") return /github/i.test(s.repo) ? "GitHub repository" : "Git repository";
    if (s.type === "image") return "Docker image";
    return "Blueprint";
  }
  const tech = RESOURCE_TECH[node.kind] ?? "Resource";
  if (node.ownership === "managed") return `Managed ${tech}`;
  return `External ${tech}`;
}

/** The mark beside the card title: the source for services (GitHub / Docker / runtime), the kind for resources. */
export function reviewMark(node: Service | Resource, manifest?: ManifestGraph): ServiceMarkKind {
  if ("source" in node) {
    if (node.source.type === "git") return "github";
    if (node.source.type === "image") return technologyFromImage(node.source.image)?.mark ?? "docker";
  }
  return serviceKind(node, manifest).mark;
}

const OP_RANK = { create: 0, update: 1, delete: 2 } as const;
const TYPE_RANK: Record<string, number> = { service: 0, resource: 1, route: 2, binding: 3, manifest: 4 };

/** Lead = the first added service, else the first added resource, else the first change. */
function pickLead(groups: ChangeGroup[]): ChangeGroup | undefined {
  return [...groups].sort(
    (a, b) => OP_RANK[a.op] - OP_RANK[b.op] || (TYPE_RANK[a.nodeType] ?? 9) - (TYPE_RANK[b.nodeType] ?? 9)
  )[0];
}

export interface ReviewInput {
  working: ManifestGraph;
  deployed?: ManifestGraph;
  env: Pick<Environment, "name" | "connectionId" | "region" | "deployedRevisionId" | "target">;
  changeset: Changeset | undefined;
  revisions?: { id: string; number: number }[];
  connections?: ConnectionLike[];
  providers?: ProviderLike[];
}

export function hostingFor(
  env: ReviewInput["env"],
  connections: ConnectionLike[] = [],
  providers: ProviderLike[] = []
): { hosting: ReviewCardModel["hosting"]; region: string | null } {
  const connection = connections.find((c) => c.id === env.connectionId);
  const provider = connection ? providers.find((p) => p.id === connection.provider) : undefined;
  const hosting = connection
    ? { label: provider?.displayName ?? connection.label, providerId: connection.provider, availability: provider?.availability }
    : null;
  // A chosen target names the cloud region the environment is planned against;
  // otherwise the environment's own region id, labelled by its provider.
  const targetProvider = env.target ? providers.find((p) => p.id === env.target!.provider) : undefined;
  const region =
    (env.target && (targetProvider?.regions.find((r) => r.id === env.target!.region)?.label ?? env.target.region)) ||
    provider?.regions.find((r) => r.id === env.region)?.label ||
    env.region ||
    null;
  return { hosting, region };
}

export function reviewCardModel(input: ReviewInput): ReviewCardModel {
  const { working, deployed, env, changeset } = input;
  const firstDeployment = !env.deployedRevisionId;
  const running = input.revisions?.find((r) => r.id === env.deployedRevisionId);
  const subtitle = firstDeployment
    ? `First deployment to ${env.name}`
    : `Next deployment to ${env.name}${running ? ` · running revision ${running.number}` : ""}`;
  const { hosting, region } = hostingFor(env, input.connections, input.providers);

  const groups = changeset ? groupChangeItems(changeset, { working, deployed }) : [];
  const lead = pickLead(groups);
  const others = lead ? groups.filter((g) => g !== lead) : [];
  const cost = changeset
    ? estimateDelta(changeset)
    : { currentUsd: 0, afterUsd: 0, deltaUsd: 0, simulated: false, basisLabel: undefined };

  let leadModel: ReviewLead | null = null;
  if (lead) {
    const graph = lead.op === "delete" ? (deployed ?? working) : working;
    const node =
      graph.services.find((s) => s.id === lead.nodeId) ?? graph.resources.find((r) => r.id === lead.nodeId);
    const leadItem = lead.items[0];
    leadModel = {
      nodeId: lead.nodeId,
      nodeType: lead.nodeType,
      op: lead.op,
      title: lead.title,
      name: node?.name ?? leadItem?.nodeName ?? lead.nodeId,
      // Without the manifest a web service reads "Web service" (as drawn); the
      // public/private split needs routes a first service rarely has yet.
      kindLabel: node ? serviceKind(node).label : lead.nodeType === "route" ? "Route" : "Change",
      mark: node ? reviewMark(node, graph) : "unknown",
      source: node ? sourceDisplay(node) : "—",
      costDeltaUsd: lead.costDeltaUsd,
    };
  }

  return {
    empty: groups.length === 0,
    subtitle,
    firstDeployment,
    lead: leadModel,
    others,
    hosting,
    region,
    currentUsd: cost.currentUsd,
    afterUsd: cost.afterUsd,
    deltaUsd: cost.deltaUsd,
    simulated: cost.simulated,
    ...(cost.basisLabel ? { costLabel: cost.basisLabel } : {}),
  };
}

/* ------------------------------ deploy control ----------------------------- */

export interface PlanLike {
  blocked?: string;
  requiresApproval: boolean;
  requiredRole?: WorkspaceRole;
}

export interface DeployControl {
  label: string;
  disabled: boolean;
  disabledReason?: string;
  /** production: the environment name must be typed first (D9) */
  needsTyping: boolean;
  /** the only thing missing is the typed name (the field itself says so) */
  awaitingTyping: boolean;
  /** shown under the card when the deploy waits for an admin */
  approvalNote?: string;
}

/**
 * The primary button of 04b. One authority for "would be refused": the
 * server's `deploy.plan`. Until it lands the button waits; a viewer is told
 * before the click; production keeps its typed confirmation; an environment
 * that requires approval says "Request approval", because `deploy.apply`
 * there starts a deployment that waits for an admin.
 */
export function deployControl(args: {
  plan: PlanLike | undefined;
  planError?: string;
  role: WorkspaceRole | null | undefined;
  env: Pick<Environment, "name" | "class" | "policies">;
  typed: string;
  empty: boolean;
  /** what the import review still needs before this may deploy (`importReviewBlock`), or that it is loading */
  importBlock?: string;
}): DeployControl {
  const { plan, planError, role, env, typed, empty } = args;
  const requiresApproval = plan?.requiresApproval ?? env.policies.approvalRequired;
  const label = requiresApproval ? "Request approval" : "Deploy service";
  const needsTyping = env.class === "production";
  const approvalNote = requiresApproval
    ? role === "admin"
      ? `${env.name} requires approval. The deployment waits until another workspace admin approves it.`
      : `${env.name} requires approval. The deployment waits until a workspace admin approves it.`
    : undefined;
  const base = { label, needsTyping, approvalNote, awaitingTyping: false };
  const off = (disabledReason: string): DeployControl => ({ ...base, disabled: true, disabledReason });

  if (empty) return off(`Nothing to deploy — the draft matches what ${env.name} runs.`);
  const required = plan?.requiredRole ?? "editor";
  if (!roleReaches(role, required))
    return off(`Deploying needs the Developer role and you are a Viewer. Ask a workspace admin to raise your role.`);
  if (planError) return off(planError);
  if (!plan) return off("Checking whether this can deploy…");
  if (plan.blocked) return off(plan.blocked);
  if (args.importBlock) return off(args.importBlock);
  if (needsTyping && typed.trim() !== env.name)
    return { ...off(`Type “${env.name}” to confirm — this changes production.`), awaitingTyping: true };
  return { ...base, disabled: false };
}
