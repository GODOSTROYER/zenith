/**
 * D3: how Zenith runs an environment, and which cloud it targets.
 *
 * `env.setManagementMode` records the explicit choice (manual, Zenith-managed
 * in your cloud, fully Zenith-managed) and says what each one still needs.
 * `env.setTarget` records the cloud and region a person picked (usually from
 * placement). Both re-price the environment from the dated catalog in the
 * plan, so the figure a person confirms is the figure the deploy plan shows.
 *
 * Neither action moves running infrastructure. `env.setTarget` switches the
 * environment's connection only when the workspace already has a usable
 * connection for the chosen provider AND the actor is an admin; otherwise the
 * environment keeps deploying through its current connection (Sandbox is a
 * rehearsal) and the plan says exactly what is missing.
 */
import { z } from "zod";
import { defineAction, roleOf, WORKSPACE_ROLE_RANK, type ActionContext } from "@/lib/actions/core";
import { db, q, save } from "@/lib/db/store";
import { ManagementMode, type CloudConnection, type Environment } from "@/lib/domain/types";
import { estimateManifestCost, providerName, costTargetFor } from "@/lib/cost/estimate";
import { environmentCostTarget } from "@/lib/cost/environment";
import { fmtUsd } from "@/lib/format";
import { requireEnvironment, requireProject } from "./_shared";
import { environmentBusy, activityUnavailableMessage } from "./env";

/* ------------------------------ mode metadata ----------------------------- */

export interface ModeInfo {
  mode: ManagementMode;
  title: string;
  summary: string;
  tradeoffs: string[];
  prerequisites: string[];
}

/** Plain-language descriptions, shared by the plan and the selector UI. */
export const MANAGEMENT_MODES: Record<ManagementMode, ModeInfo> = {
  manual: {
    mode: "manual",
    title: "Manual",
    summary: "Zenith writes the exact OpenTofu workspace it would apply. You download it and run it yourself.",
    tradeoffs: [
      "Zenith never touches your cloud and holds no credentials.",
      "You run plan/apply, keep the state file and handle drift and rollbacks yourself.",
    ],
    prerequisites: ["OpenTofu 1.8 or newer on your machine.", "Credentials for the target cloud in your shell."],
  },
  zenith_managed: {
    mode: "zenith_managed",
    title: "Zenith-managed (your cloud)",
    summary: "Zenith deploys into your own cloud account through observe and deploy IAM roles you grant it.",
    tradeoffs: [
      "Resources and the bill stay in your account; Zenith plans, applies, verifies and rolls back.",
      "You create and can revoke the IAM roles at any time.",
    ],
    prerequisites: [
      "An AWS connection with observe and deploy roles (Settings → Connections → AWS).",
      "A ready execution plane: Temporal, the control signing key (JWK) and an OIDC signing key with a public issuer.",
    ],
  },
  fully_managed: {
    mode: "fully_managed",
    title: "Fully Zenith-managed",
    summary: "Zenith hosts it on Zenith's own infrastructure. Nothing is granted from your cloud.",
    tradeoffs: [
      "Least setup: no cloud account, roles or keys of yours.",
      "Runs on Zenith's managed cluster in per-environment namespaces; billed by Zenith.",
    ],
    prerequisites: [
      "A workspace admin signed in as a person to enable the managed platform.",
      "The operator's managed cluster settings (ZENITH_MANAGED_*) on this installation.",
    ],
  },
};

/* --------------------------- env.setManagementMode ------------------------- */

const SetMode = z.object({ environmentId: z.string().optional(), mode: ManagementMode }).strict();
type SetMode = z.infer<typeof SetMode>;

function modeDetails(env: Environment, mode: ManagementMode): string[] {
  const info = MANAGEMENT_MODES[mode];
  const conn = q.connection(env.connectionId);
  const executes = conn ? providerName(conn.provider) : "Sandbox";
  const next = mode === "manual"
    ? "Next: download the OpenTofu workspace from the environment's Deploys page and run it."
    : mode === "zenith_managed"
      ? `Next: connect your cloud's IAM roles. Until then ${env.name} deploys through ${executes}${conn && ["sandbox", "localstack"].includes(conn.provider) ? " (simulated, not billed)" : ""}.`
      : "Next: enable the managed platform in Settings → Connections.";
  return [info.summary, ...info.tradeoffs, `Needs: ${info.prerequisites.join(" ")}`, next];
}

defineAction<SetMode>({
  id: "env.setManagementMode",
  title: "Choose how Zenith runs this environment",
  category: "environment",
  risk: "low",
  requiredRole: "editor",
  mutates: true,
  input: SetMode,
  async plan(ctx, input) {
    const env = requireEnvironment(ctx, input.environmentId);
    const same = env.managementMode === input.mode;
    return {
      summary: same ? `${env.name} is already ${MANAGEMENT_MODES[input.mode].title}.` : `Run ${env.name} as ${MANAGEMENT_MODES[input.mode].title}.`,
      details: [...modeDetails(env, input.mode), "Nothing running is moved, stopped or deleted by this choice."],
      costDeltaUsd: 0, risk: "low", warnings: [], requiresApproval: false,
      ...(same ? { blocked: `${env.name} already uses this mode.` } : {}),
    };
  },
  async execute(ctx, input) {
    const env = requireEnvironment(ctx, input.environmentId);
    env.managementMode = input.mode;
    save(env.projectId);
    return { ok: true, summary: `${env.name} is now ${MANAGEMENT_MODES[input.mode].title}.`, data: { environmentId: env.id, managementMode: input.mode } };
  },
});

/* ------------------------------- env.setTarget ----------------------------- */

const SetTarget = z.object({
  environmentId: z.string().optional(),
  provider: z.string().min(1).max(40).regex(/^[a-z0-9_-]+$/),
  region: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
  candidateId: z.string().max(500).optional(),
  catalogVersion: z.string().max(80).optional(),
  monthlyUsd: z.number().finite().nonnegative().optional(),
  managementMode: ManagementMode.optional(),
}).strict();
type SetTarget = z.infer<typeof SetTarget>;

const USABLE = new Set<CloudConnection["status"]>(["healthy"]);

/** A connection in this workspace that can carry the chosen provider. */
export function connectionForTarget(workspaceId: string, provider: string): CloudConnection | undefined {
  return db().connections.find((c) => c.workspaceId === workspaceId && c.provider === provider && USABLE.has(c.status));
}

async function targetPlan(ctx: ActionContext, input: SetTarget) {
  const env = requireEnvironment(ctx, input.environmentId);
  const project = requireProject(ctx, env.projectId);
  const current = q.connection(env.connectionId);
  const isAdmin = WORKSPACE_ROLE_RANK[roleOf(ctx.actor, ctx.workspaceId)] >= WORKSPACE_ROLE_RANK.admin;
  const candidate = connectionForTarget(ctx.workspaceId, input.provider);
  const mode = input.managementMode ?? env.managementMode;
  // Fully managed runs on the zenith provider; manual never switches what executes.
  const switchTo = mode === "manual" ? undefined : candidate && candidate.id !== env.connectionId && isAdmin ? candidate : undefined;
  const busy = switchTo ? await environmentBusy(ctx, env.id) : undefined;

  const before = estimateManifestCost(project.workingManifest, environmentCostTarget(env), { envName: env.name, envClass: env.class });
  const afterTarget = costTargetFor({ region: input.region, target: { provider: input.provider, region: input.region, selectedAt: "" } }, switchTo?.provider ?? current?.provider, switchTo?.region ?? current?.region);
  const after = estimateManifestCost(project.workingManifest, afterTarget, { envName: env.name, envClass: env.class });

  const details = [
    `${env.name} will be planned and priced for ${providerName(input.provider)} ${input.region}: ${fmtUsd(after.totalUsd)}/month (estimate${after.simulated ? "; simulated: not billed" : ""}), was ${fmtUsd(before.totalUsd)}/month.`,
    `Priced from: ${after.label}`,
  ];
  if (input.monthlyUsd !== undefined && Math.abs(input.monthlyUsd - after.totalUsd) >= 0.01)
    details.push(`The placement comparison showed ${fmtUsd(input.monthlyUsd)}/month; the plan figure above is priced for the whole working manifest in this environment.`);
  if (switchTo) details.push(`${env.name} will deploy through ${switchTo.label} (${providerName(switchTo.provider)}). Anything running through ${current?.label ?? "the previous connection"} keeps running; nothing is moved or deleted.`);
  else if (mode === "manual") details.push(`Manual mode: Zenith does not deploy ${env.name}. Download the OpenTofu workspace from the Deploys page and run it yourself.`);
  else if (candidate && !isAdmin) details.push(`A ${providerName(input.provider)} connection exists, but only a workspace admin can point ${env.name} at it. ${env.name} keeps deploying through ${current?.label ?? "its current connection"}.`);
  else if (!candidate) details.push(`No ${providerName(input.provider)} connection is set up yet, so ${env.name} keeps deploying through ${current?.label ?? "its current connection"}${current && ["sandbox", "localstack"].includes(current.provider) ? " as a simulated rehearsal" : ""}. ${input.provider === "aws" ? "Connect AWS (Settings → Connections → AWS) to deploy there." : `Connect ${providerName(input.provider)} to deploy there.`}`);
  if (input.managementMode && input.managementMode !== env.managementMode) details.push(`Management mode becomes ${MANAGEMENT_MODES[input.managementMode].title}.`);

  let blocked: string | undefined;
  if (busy) blocked = busy.status === "authority_unavailable" ? activityUnavailableMessage : `A deployment is ${busy.status} on ${env.name}. Wait for it to finish, then change its target.`;
  return { env, project, switchTo, before, after, details, blocked };
}

defineAction<SetTarget>({
  id: "env.setTarget",
  title: "Choose the cloud and region for an environment",
  category: "environment",
  risk: "low",
  requiredRole: "editor",
  mutates: true,
  input: SetTarget,
  async plan(ctx, input) {
    const { env, after, before, details, blocked } = await targetPlan(ctx, input);
    return {
      summary: `Target ${providerName(input.provider)} ${input.region} for ${env.name}.`,
      details, costDeltaUsd: Math.round((after.totalUsd - before.totalUsd) * 100) / 100,
      risk: "low", warnings: after.basis === "flat_fallback" ? [after.label] : [], requiresApproval: false, ...(blocked ? { blocked } : {}),
    };
  },
  async execute(ctx, input) {
    const { env, switchTo, after, blocked } = await targetPlan(ctx, input);
    if (blocked) return { ok: false, summary: `${env.name} was not changed.`, error: blocked };
    env.target = {
      provider: input.provider, region: input.region, selectedAt: new Date().toISOString(),
      ...(input.candidateId ? { candidateId: input.candidateId } : {}),
      catalogVersion: after.catalogVersion ?? input.catalogVersion,
      monthlyUsd: after.totalUsd,
    };
    if (input.managementMode) env.managementMode = input.managementMode;
    if (switchTo) { env.connectionId = switchTo.id; env.region = input.region; }
    save(env.projectId);
    return {
      ok: true,
      summary: `${env.name} now targets ${providerName(input.provider)} ${input.region} (${fmtUsd(after.totalUsd)}/month estimate${after.simulated ? ", simulated: not billed" : ""}).${switchTo ? ` It deploys through ${switchTo.label}.` : ""}`,
      data: { environmentId: env.id, target: env.target, connectionId: env.connectionId, managementMode: env.managementMode, monthlyUsd: after.totalUsd },
    };
  },
});
