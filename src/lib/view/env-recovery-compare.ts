/**
 * Compare and promote (26): which pair of environments, what promoting the
 * source's deployed revision changes in the target, and what it costs.
 *
 * Reads `Environment.{id,name,class,deployedRevisionId}`, the `Changeset` that
 * `diffManifests(target deployed, source deployed)` returns, both revisions'
 * numbers, `Deployment.{environmentId,revisionId,status,outputs}` for the
 * source's preview address, and `Changeset.cost.currentMonthlyUsd` for the
 * running estimates. `deploy.promote` sends the source's whole immutable
 * revision, so every row is included — there is no per-row choice to model.
 */
import { diffManifests } from "@/lib/domain/graph";
import { emptyManifest, type ChangeOp, type Changeset, type Deployment, type Environment, type Revision } from "@/lib/domain/types";
import type { ServiceMarkKind } from "./mark-kinds";
import type { ManifestGraph } from "./manifest-shape";
import { groupChangeItems } from "./changes";
import { serviceKindOf } from "./service-kind";
import { estimateDelta, money } from "./cost";

type EnvLike = Pick<Environment, "id" | "name" | "class" | "deployedRevisionId">;

/** "staging" → "Staging": environment names are lower-case ids; the design writes them in sentence case. */
export function envDisplayName(name: string): string {
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : name;
}

export interface ComparePair {
  from?: string;
  to?: string;
}

/**
 * The pair a fresh "Compare" opens on: from = the selected environment when it
 * is not production, else the first non-production environment that runs
 * something (else the first non-production one); to = the production
 * environment. Without a production environment, to = the first other one.
 */
export function defaultComparePair(envs: readonly EnvLike[], selectedEnvId?: string): ComparePair {
  if (envs.length < 2) return {};
  const nonProd = envs.filter((e) => e.class !== "production");
  const selected = envs.find((e) => e.id === selectedEnvId);
  let from: string | undefined =
    selected && selected.class !== "production"
      ? selected.id
      : (nonProd.find((e) => e.deployedRevisionId) ?? nonProd.at(0))?.id;
  const prod = envs.find((e) => e.class === "production" && e.id !== from);
  const to = prod?.id ?? envs.find((e) => e.id !== from)?.id;
  // Every environment is production-class: promote between two of them.
  if (!from) from = (envs.find((e) => e.id !== to && e.deployedRevisionId) ?? envs.find((e) => e.id !== to))?.id;
  return { from, to };
}

export interface ResolvedPair {
  from?: string;
  to?: string;
  /** the URL's `from`/`to` differ from the resolved pair and should be replaced */
  needsUrlUpdate: boolean;
}

/**
 * The URL's `from`/`to` when they name two distinct environments of this
 * project; any missing, unknown or clashing side is filled from the defaults.
 * With fewer than two environments there is no pair (and nothing to write).
 */
export function resolveComparePair(
  envs: readonly EnvLike[],
  selectedEnvId: string | undefined,
  params: { from?: string; to?: string }
): ResolvedPair {
  if (envs.length < 2) return { needsUrlUpdate: false };
  const known = (id?: string) => (id && envs.some((e) => e.id === id) ? id : undefined);
  let from = known(params.from);
  let to = known(params.to);
  if (from && to && from === to) to = undefined;
  const d = defaultComparePair(envs, selectedEnvId);
  if (!from) from = d.from && d.from !== to ? d.from : envs.find((e) => e.id !== to && e.deployedRevisionId)?.id ?? envs.find((e) => e.id !== to)?.id;
  if (!to) to = d.to && d.to !== from ? d.to : envs.find((e) => e.id !== from && e.class === "production")?.id ?? envs.find((e) => e.id !== from)?.id;
  return { from, to, needsUrlUpdate: from !== params.from || to !== params.to };
}

export type CompareState =
  /** fewer than two environments: nothing to compare with */
  | "single-env"
  /** the source has never been deployed: there is no revision to promote */
  | "source-empty"
  /** both run the same revision: nothing to promote */
  | "same-revision"
  | "ready";

export function compareState(envCount: number, from?: EnvLike, to?: EnvLike): CompareState {
  if (envCount < 2 || !from || !to) return "single-env";
  if (!from.deployedRevisionId) return "source-empty";
  if (from.deployedRevisionId === to.deployedRevisionId) return "same-revision";
  return "ready";
}

export interface PromoteRow {
  key: string;
  nodeId: string;
  op: ChangeOp;
  /** the node's name: "web", "Postgres", "api.atlas.app" */
  name: string;
  mark: ServiceMarkKind;
  /** "Added", "Changed", "Removed" */
  kindLabel: string;
  /** second line: the kind ("Website"), the fields changed, or the explanation */
  detail: string;
  /** "r2 → r3", "New in r3", "Removed in r3" — no version field exists, revision numbers are what is true */
  versionText: string;
}

const KIND_LABEL: Record<ChangeOp, string> = { create: "Added", update: "Changed", delete: "Removed" };

export function promoteVersionText(op: ChangeOp, targetRevision?: number, sourceRevision?: number): string {
  const s = sourceRevision !== undefined ? `r${sourceRevision}` : undefined;
  const t = targetRevision !== undefined ? `r${targetRevision}` : undefined;
  if (op === "create") return s ? `New in ${s}` : "New";
  if (op === "delete") return s ? `Removed in ${s}` : "Removed";
  return t && s ? `${t} → ${s}` : s ? `Changed in ${s}` : "Changed";
}

/**
 * One row per thing that changes in the target, grouped as the review lists
 * them (a route or binding created with its service folds into that row).
 * `target` is the target's deployed manifest (empty when it runs nothing),
 * `source` the source's deployed manifest.
 */
export function promoteRows(
  changeset: Pick<Changeset, "items">,
  manifests: { source: ManifestGraph; target: ManifestGraph },
  revisions: { source?: number; target?: number } = {}
): PromoteRow[] {
  return groupChangeItems(changeset, { working: manifests.source, deployed: manifests.target }).map((g) => {
    const head = g.items[0];
    const m = g.op === "delete" ? manifests.target : manifests.source;
    const isNode = g.nodeType === "service" || g.nodeType === "resource";
    return {
      key: `${g.op}-${g.key}`,
      nodeId: g.nodeId,
      op: g.op,
      name: head.nodeName,
      mark: isNode ? serviceKindOf(m, g.nodeId).mark : "unknown",
      kindLabel: KIND_LABEL[g.op],
      detail: isNode ? g.subtitle : g.title,
      versionText: promoteVersionText(g.op, revisions.target, revisions.source),
    };
  });
}

type PromotionSide = Pick<Environment, "id" | "projectId" | "deployedRevisionId" | "activeDeploymentId" | "class">;
type PromotionRevision = Pick<Revision, "id" | "projectId" | "number" | "manifest">;

/**
 * Compare only the full saved revision. This is a review of affected things,
 * not proof that staging was tested and not a held server approval. Version
 * and target changes invalidate the client dialog rather than retargeting it.
 */
export function wholePromotionReview(
  projectId: string,
  from: PromotionSide,
  to: PromotionSide,
  source: PromotionRevision | undefined,
  target: PromotionRevision | undefined,
) {
  if (!projectId || from.projectId !== projectId || to.projectId !== projectId || from.id === to.id ||
    !source || source.projectId !== projectId || source.id !== from.deployedRevisionId ||
    source.id === to.deployedRevisionId ||
    (to.deployedRevisionId ? target?.id !== to.deployedRevisionId || target?.projectId !== projectId : !!target)) return undefined;

  const working = source.manifest;
  const deployed = target?.manifest ?? emptyManifest();
  const diff = diffManifests(deployed, working);
  return {
    key: JSON.stringify([projectId, from.id, source.id, to.id, to.class, to.deployedRevisionId, to.activeDeploymentId]),
    rows: promoteRows(diff, { source: working, target: deployed }, { source: source.number, target: target?.number }),
    warnings: diff.warnings,
  };
}

export interface PreviewLink {
  url: string;
  /** the sandbox invented the address (`Output.simulated`) */
  simulated: boolean;
}

/**
 * Where the source environment can be opened: the first `url` output of its
 * latest succeeded deployment of the revision it runs. Null when none exists —
 * the panel hides "Preview" rather than invent an address.
 */
export function sourcePreview(
  deployments: readonly Pick<Deployment, "environmentId" | "revisionId" | "status" | "outputs" | "createdAt">[],
  env: Pick<Environment, "id" | "deployedRevisionId"> | undefined
): PreviewLink | null {
  if (!env?.deployedRevisionId) return null;
  const latest = deployments
    .filter((d) => d.environmentId === env.id && d.revisionId === env.deployedRevisionId && d.status === "succeeded")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const out = latest?.outputs.find((o) => o.kind === "url" && o.value);
  return out ? { url: out.value, simulated: out.simulated === true } : null;
}

export interface PromoteCost {
  /** est. monthly cost of what the target runs now */
  targetNowUsd: number;
  /** after promoting — only once a plan priced it */
  targetAfterUsd?: number;
  deltaUsd?: number;
  /** est. monthly cost of what the source runs now */
  sourceUsd?: number;
  /** nothing here is billed (Sandbox / LocalStack) */
  simulated: boolean;
}

/** Running estimates from each environment's changeset; the promote plan's `costDeltaUsd` once planned. */
export function promoteCost(
  target: Pick<Changeset, "projectedMonthlyUsd" | "totalCostDeltaUsd" | "cost"> | undefined,
  source: Pick<Changeset, "projectedMonthlyUsd" | "totalCostDeltaUsd" | "cost"> | undefined,
  planDeltaUsd?: number
): PromoteCost {
  const targetNowUsd = target ? estimateDelta(target).currentUsd : 0;
  const planned = typeof planDeltaUsd === "number" && Number.isFinite(planDeltaUsd);
  return {
    targetNowUsd,
    ...(planned ? { deltaUsd: planDeltaUsd, targetAfterUsd: Math.round((targetNowUsd + planDeltaUsd) * 100) / 100 } : {}),
    ...(source ? { sourceUsd: estimateDelta(source).currentUsd } : {}),
    simulated: Boolean(target?.cost?.simulated || source?.cost?.simulated),
  };
}

/** The line under "Production estimate". */
export function promoteCostSentence(cost: PromoteCost, targetName: string): string {
  const what = `your monthly ${targetName.toLowerCase()} cost`;
  if (cost.deltaUsd === undefined) return `What ${targetName} runs now. Review to see what promoting changes.`;
  if (Math.abs(cost.deltaUsd) < 0.005) return `No change to ${what}.`;
  return cost.deltaUsd > 0
    ? `Adds ${money(cost.deltaUsd, { perMonth: true })} est. to ${what}.`
    : `Saves ${money(-cost.deltaUsd, { perMonth: true })} est. on ${what}.`;
}
