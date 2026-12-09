import { dayLabel } from "@/lib/format";
import type { Deployment, Environment } from "@/lib/types";

/** Live = succeeded (what the pill calls it) · Other = in flight, cancelled, rolled back. */
export type StatusFilter = "all" | "live" | "failed" | "other";

export const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "live", label: "Live" },
  { value: "failed", label: "Failed" },
  { value: "other", label: "Other" },
];

export type DeployListItem =
  | { type: "day"; key: string; label: string; count: number }
  | { type: "deployment"; key: string; deployment: Deployment; firstOfDay: boolean };

export function matchesFilter(deployment: Deployment, filter: StatusFilter): boolean {
  if (filter === "all") return true;
  if (filter === "live") return deployment.status === "succeeded";
  if (filter === "failed") return deployment.status === "failed";
  return deployment.status !== "succeeded" && deployment.status !== "failed";
}

const at = (iso: string) => new Date(iso).getTime();

export function newestFirst(deployments: Deployment[]): Deployment[] {
  return [...deployments].sort((a, b) => at(b.createdAt) - at(a.createdAt));
}

/**
 * The deployment an environment is running on: the newest one that succeeded
 * with the environment's deployed revision. (`activeDeploymentId` is the
 * in-flight lease, not this.)
 */
export function currentDeploymentId(environment: Environment | undefined, sorted: Deployment[]): string | undefined {
  if (!environment?.deployedRevisionId) return undefined;
  return sorted.find((d) => d.status === "succeeded" && d.revisionId === environment.deployedRevisionId)?.id;
}

/** Flatten newest-first deployments into day labels and rows; `sticky` indexes the labels. */
export function groupByDay(sorted: Deployment[]): { items: DeployListItem[]; sticky: number[] } {
  const items: DeployListItem[] = [];
  const sticky: number[] = [];
  let day: Extract<DeployListItem, { type: "day" }> | undefined;
  let dayStart = Number.NaN;

  for (const deployment of sorted) {
    const date = new Date(deployment.createdAt);
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    if (!day || start !== dayStart) {
      day = { type: "day", key: `day:${start}`, label: dayLabel(deployment.createdAt), count: 0 };
      dayStart = start;
      sticky.push(items.length);
      items.push(day);
    }
    items.push({ type: "deployment", key: deployment.id, deployment, firstOfDay: day.count === 0 });
    day.count += 1;
  }
  return { items, sticky };
}
