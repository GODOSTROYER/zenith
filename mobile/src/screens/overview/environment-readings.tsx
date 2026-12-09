import type { ReactNode } from "react";

import { useCost, useHealth } from "@/lib/queries";

import type { Reading } from "./glance";

const NONE: Reading[] = [];

interface EnvironmentReadingsProps {
  /** a short, capped list — see `probeTargets` */
  environmentIds: string[];
  /** return elements only; this is called during render and is not a component */
  children: (readings: Reading[]) => ReactNode;
}

/**
 * Health and cost for a short list of environments, gathered into one array
 * so the status sentence can be derived in render — no effect, no mirrored
 * state. Each link of the chain reads exactly one environment, which keeps the
 * Rules of Hooks while the list length varies. The queries share their cache
 * with every other reader of the same keys (the environment dots in the
 * project ledger), so nothing is fetched twice.
 */
export function EnvironmentReadings({ environmentIds, children }: EnvironmentReadingsProps) {
  if (environmentIds.length === 0) return <>{children(NONE)}</>;
  return <ReadingLink environmentIds={environmentIds} index={0} gathered={NONE} render={children} />;
}

function ReadingLink({ environmentIds, index, gathered, render }: { environmentIds: string[]; index: number; gathered: Reading[]; render: (readings: Reading[]) => ReactNode }) {
  const environmentId = environmentIds[index];
  const health = useHealth(environmentId);
  const cost = useCost(environmentId);
  const readings: Reading[] = [...gathered, { environmentId, health: health.data, healthPending: health.isPending, cost: cost.data }];

  if (index + 1 < environmentIds.length) return <ReadingLink environmentIds={environmentIds} index={index + 1} gathered={readings} render={render} />;
  return <>{render(readings)}</>;
}
