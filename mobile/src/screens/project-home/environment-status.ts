import type { Deployment, Environment, Output, Revision } from "@/lib/types";

/** What the selected environment is doing, in the words the hero uses. */
export type EnvironmentPhase = "live" | "deploying" | "rolling_back" | "awaiting_approval" | "failed" | "not_deployed";

export interface EnvironmentStatus {
  phase: EnvironmentPhase;
  /** the environment's latest deployment — the one the status sentence is about */
  deployment?: Deployment;
  /** the revision the environment serves right now, if it serves anything */
  liveRevision?: Revision;
  /** the revision an in-flight, waiting or failed deployment is for */
  targetRevision?: Revision;
  /** a deployment is moving or waiting on a decision, so another plan cannot start */
  busy: boolean;
}

/** A query result reduced to what a presentational piece needs. */
export interface Loadable<T> {
  data: T | undefined;
  loading: boolean;
  failed: boolean;
}

/** `stale` marks data kept from a previous key (another environment) — it must not be shown as this one's. */
export function toLoadable<T>(query: { data: T | undefined; isPending: boolean; isError: boolean }, stale = false): Loadable<T> {
  if (stale) return { data: undefined, loading: true, failed: false };
  return { data: query.data, loading: query.isPending, failed: query.isError && query.data === undefined };
}

/**
 * Typed state → one phase. A cancelled or rolled-back deployment leaves the
 * environment on whatever it served before, so it reads as live (or not
 * deployed), never as a failure.
 */
export function describeEnvironment(environment: Environment, latest: Deployment | undefined, revisions: Revision[]): EnvironmentStatus {
  const byId = (id: string | undefined) => (id ? revisions.find((revision) => revision.id === id) : undefined);
  const settled = environment.deployedRevisionId ? "live" : "not_deployed";
  const targetRevision = byId(latest?.revisionId);
  const liveRevision = byId(environment.deployedRevisionId) ?? (latest?.status === "succeeded" ? targetRevision : undefined);

  let phase: EnvironmentPhase = settled;
  switch (latest?.status) {
    case "planning":
    case "applying":
    case "verifying":
      phase = "deploying";
      break;
    case "rolling_back":
      phase = "rolling_back";
      break;
    case "awaiting_approval":
      phase = "awaiting_approval";
      break;
    case "failed":
      phase = "failed";
      break;
    case "succeeded":
      phase = "live";
      break;
  }

  return {
    phase,
    deployment: latest,
    liveRevision,
    targetRevision,
    busy: phase === "deploying" || phase === "rolling_back" || phase === "awaiting_approval",
  };
}

/**
 * The deployment whose outputs describe what the environment serves now: the
 * latest one when it succeeded, otherwise the newest success in its history.
 */
export function servingDeployment(environment: Environment, latest: Deployment | undefined, history: Deployment[] | undefined): Deployment | undefined {
  if (latest?.status === "succeeded") return latest;
  if (!environment.deployedRevisionId) return undefined;
  const succeeded = (history ?? []).filter((deployment) => deployment.status === "succeeded").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return succeeded.find((deployment) => deployment.revisionId === environment.deployedRevisionId) ?? succeeded[0];
}

/** The addresses a deployment published, in the order it published them. */
export const urlOutputs = (deployment: Deployment | undefined): Output[] => (deployment?.outputs ?? []).filter((output) => output.kind === "url");

/** Outputs sometimes carry a bare host; a browser needs a scheme. */
export const browsableUrl = (value: string) => (/^https?:\/\//i.test(value) ? value : `https://${value}`);
