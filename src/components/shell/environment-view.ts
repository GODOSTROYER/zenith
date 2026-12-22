/**
 * What the environment pill, the environment switcher (24) and the hosting
 * selector say about an environment — derived from the real payload only.
 * Pure, so it is tested without a DOM.
 */
import type { Changeset, CloudConnection, Deployment, Environment } from "@/lib/domain/types";
import {exactEnvironmentWriter,holdRecordState} from "@/lib/view/held-release-state";
import { PROVIDER_MARK_NAME, providerMarkFor, type ProviderMarkKind } from "@/lib/view/mark-kinds";

export type EnvironmentState = "Live" | "Running" | "Deploying" | "Not deployed" | "Held locally" | "Status unconfirmed";

/** Live (production running) / Running / Deploying / Not deployed. No expiry exists, so never "24h left". */
export function environmentState(
  env:Pick<Environment,"class"|"deployedRevisionId"|"activeDeploymentId">&Partial<Pick<Environment,"id"|"projectId">>,rows:readonly Deployment[]=[]
):EnvironmentState{
  if(env.activeDeploymentId!=null){
    const d=exactEnvironmentWriter(rows,env.projectId,env.id,env.activeDeploymentId);
    if(!d)return "Status unconfirmed";
    if(d.guidedReviewHeld===true)return holdRecordState(d)==="held"?"Held locally":"Status unconfirmed";
    return ["planning","awaiting_approval","applying","verifying","rolling_back"].includes(d.status)?"Deploying":"Status unconfirmed";
  }
  if (!env.deployedRevisionId) return "Not deployed";
  return env.class === "production" ? "Live" : "Running";
}

export const isProduction = (env: Pick<Environment, "class"> | undefined): boolean => env?.class === "production";

/** "Production" on desktop, "Prod" on phones (05 phone); other names as they are. */
export function shortEnvironmentName(name: string): string {
  return /^production$/i.test(name.trim()) ? "Prod" : name;
}

export interface Hosting {
  /** backend provider id, e.g. "zenith", "aws", "sandbox" */
  provider?: string;
  /** the mark to draw, when the provider has one */
  mark: ProviderMarkKind | null;
  /** "Zenith", "AWS", "Sandbox" */
  name: string;
  region?: string;
  /** Sandbox and LocalStack: nothing is billed or really provisioned */
  simulated: boolean;
}

const SIMULATED = new Set(["sandbox", "localstack"]);

/**
 * Where an environment runs: its chosen target, else its connection, else the
 * provider its changeset was priced for. Display names come from the
 * bootstrap's provider list when it has one.
 */
export function environmentHosting(
  env: Pick<Environment, "connectionId" | "region" | "target"> | undefined,
  opts: {
    connections?: readonly Pick<CloudConnection, "id" | "provider" | "region">[];
    providers?: readonly { id: string; displayName: string }[];
    changeset?: Pick<Changeset, "cost">;
  } = {}
): Hosting {
  const connection = env ? opts.connections?.find((c) => c.id === env.connectionId) : undefined;
  const provider = env?.target?.provider ?? connection?.provider ?? opts.changeset?.cost?.provider;
  const region = env?.target?.region || env?.region || connection?.region || opts.changeset?.cost?.region || undefined;
  const mark = providerMarkFor(provider);
  const listed = opts.providers?.find((p) => p.id === provider)?.displayName;
  const name = mark ? PROVIDER_MARK_NAME[mark] : (listed ?? (provider ? provider : "Hosting not chosen"));
  return { provider, mark, name, region, simulated: Boolean(provider && SIMULATED.has(provider)) };
}

/**
 * How many services and resources run in the environment now: the nodes its
 * running-cost estimate prices. Undefined when nothing is deployed or the
 * estimate has not arrived.
 */
export function deployedNodeCount(
  env: Pick<Environment, "deployedRevisionId">,
  changeset: Pick<Changeset, "cost"> | undefined
): number | undefined {
  if (!env.deployedRevisionId) return undefined;
  const nodes = (changeset?.cost as { deployedPerNodeMonthlyUsd?: Record<string, number> } | undefined)?.deployedPerNodeMonthlyUsd;
  return nodes ? Object.keys(nodes).length : undefined;
}

/** The running estimate (what is deployed now) — undefined when nothing runs. */
export function runningMonthlyUsd(
  env: Pick<Environment, "deployedRevisionId">,
  changeset: Pick<Changeset, "cost"> | undefined
): number | undefined {
  if (!env.deployedRevisionId) return undefined;
  const value = changeset?.cost?.currentMonthlyUsd;
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
