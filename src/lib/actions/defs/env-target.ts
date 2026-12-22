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
import { awsPrivateBetaEnabled,providerOperationBlock } from "@/lib/beta/profile";
import { z } from "zod";
import { defineAction, roleOf, WORKSPACE_ROLE_RANK, type ActionContext } from "@/lib/actions/core";
import { db, q, save } from "@/lib/db/store";
import { ManagementMode, type CloudConnection, type Environment } from "@/lib/domain/types";
import { estimateManifestCost, providerName, costTargetFor } from "@/lib/cost/estimate";
import { environmentCostTarget } from "@/lib/cost/environment";
import { fmtUsd } from "@/lib/format";
import { MANAGEMENT_MODES } from "@/lib/domain/management-modes";
import { requireEnvironment, requireProject } from "./_shared";
import { environmentBusy, activityUnavailableMessage } from "./env";

/* ------------------------------ mode metadata ----------------------------- */

// The sentences live in a browser-safe module so the selector can show exactly
// what this plan says; re-exported here for server callers.
export { MANAGEMENT_MODES, MANAGEMENT_MODE_ORDER, type ModeInfo } from "@/lib/domain/management-modes";

/* --------------------------- env.setManagementMode ------------------------- */

const SetMode = z.object({ environmentId: z.string().optional(), mode: ManagementMode }).strict();
type SetMode = z.infer<typeof SetMode>;

function modeDetails(env: Environment, mode: ManagementMode): string[] {
  const info = MANAGEMENT_MODES[mode];
  const conn = q.connection(env.connectionId);
  const executes = conn ? `${conn.label} (${providerName(conn.provider)})` : "the Sandbox";
  const simulated = !conn || ["sandbox", "localstack"].includes(conn.provider);
  const next = mode === "manual"
    ? `Next: download the OpenTofu workspace from ${env.name}'s Deploys page and run it.${simulated ? ` Zenith's Deploy button stays available only as a rehearsal on ${executes} (simulated, not billed).` : ""}`
    : mode === "zenith_managed"
      ? `Next: connect your AWS account's observe and deploy roles (Platform → Connections → AWS). Until that connection is verified and ${env.name} points at it, ${env.name} deploys through ${executes}${simulated ? " (simulated, not billed)" : ""}.`
      : `Next: a workspace admin enables the managed platform (Settings → Connections → Use the managed platform). Until then ${env.name} deploys through ${executes}${simulated ? " (simulated, not billed)" : ""}.`;
  return [info.summary, `On deploy: ${info.onDeploy}`, ...info.tradeoffs, ...info.prerequisites.map((p) => `Needs: ${p}`), next];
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
  // In the beta, a provider/region quote cannot implicitly choose a different
  // account. Preserve the actual saved one when it already matches.
  const beta=awsPrivateBetaEnabled();
  const candidate=beta && current?.workspaceId===ctx.workspaceId && current.provider===input.provider
    ? current : connectionForTarget(ctx.workspaceId,input.provider);
  const mode = input.managementMode ?? env.managementMode;
  // Fully managed runs on the zenith provider; manual never switches what executes.
  const switchTo = mode === "manual" ? undefined : candidate && candidate.id !== env.connectionId && isAdmin ? candidate : undefined;
  const implicitBetaSwitch=beta && !!switchTo;
  const busy = switchTo && !implicitBetaSwitch ? await environmentBusy(ctx, env.id) : undefined;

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
  if (implicitBetaSwitch) {
    blocked="Choose the exact account in this environment's Cloud accounts before saving this provider target.";
    details.splice(0,details.length,blocked);
  } else if (switchTo && (!Number.isSafeInteger(env.connectionGeneration??0) || (env.connectionGeneration??0)<0 || (env.connectionGeneration??0)>=Number.MAX_SAFE_INTEGER))
    blocked="The saved target history cannot be verified. Contact a workspace admin.";
  else if (busy) blocked = busy.status === "authority_unavailable" ? activityUnavailableMessage : `A deployment is ${busy.status} on ${env.name}. Wait for it to finish, then change its target.`;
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
    const blockedByProfile = providerOperationBlock(input.provider);
    if (blockedByProfile) return { summary: "Target not offered.", details: [blockedByProfile], costDeltaUsd: 0, risk: "low", warnings: [], requiresApproval: false, blocked: blockedByProfile };
    const { env, after, before, details, blocked } = await targetPlan(ctx, input);
    return {
      summary: `Target ${providerName(input.provider)} ${input.region} for ${env.name}.`,
      details, costDeltaUsd: Math.round((after.totalUsd - before.totalUsd) * 100) / 100,
      risk: "low", warnings: after.basis === "flat_fallback" ? [after.label] : [], requiresApproval: false, ...(blocked ? { blocked } : {}),
    };
  },
  async execute(ctx, input) {
    const blockedByProfile = providerOperationBlock(input.provider);
    if (blockedByProfile) return { ok: false, summary: "Target not changed.", error: blockedByProfile };
    const { env, switchTo, after, blocked } = await targetPlan(ctx, input);
    if (blocked) return { ok: false, summary: `${env.name} was not changed.`, error: blocked };
    env.target = {
      provider: input.provider, region: input.region, selectedAt: new Date().toISOString(),
      ...(input.candidateId ? { candidateId: input.candidateId } : {}),
      catalogVersion: after.catalogVersion ?? input.catalogVersion,
      monthlyUsd: after.totalUsd,
    };
    if (input.managementMode) env.managementMode = input.managementMode;
    if (switchTo) { env.connectionId = switchTo.id; env.region = input.region; env.connectionGeneration=(env.connectionGeneration??0)+1; }
    save(env.projectId);
    return {
      ok: true,
      summary: `${env.name} now targets ${providerName(input.provider)} ${input.region} (${fmtUsd(after.totalUsd)}/month estimate${after.simulated ? ", simulated: not billed" : ""}).${switchTo ? ` It deploys through ${switchTo.label}.` : ""}`,
      data: { environmentId: env.id, target: env.target, connectionId: env.connectionId, managementMode: env.managementMode, monthlyUsd: after.totalUsd },
    };
  },
});
