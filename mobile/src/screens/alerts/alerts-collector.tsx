import type { ReactNode } from "react";

import { useAlerts } from "@/lib/queries";
import type { AlertEvent, AlertRule } from "@/lib/types";

/** One project's alerts query, as far as it has got. */
export interface ProjectAlerts {
  projectId: string;
  /** false until this project's alerts have arrived at least once */
  loaded: boolean;
  isPending: boolean;
  error: Error | null;
  rules: AlertRule[];
  events: AlertEvent[];
}

type Render = (results: ProjectAlerts[]) => ReactNode;

interface LevelProps {
  ids: string[];
  index: number;
  acc: ProjectAlerts[];
  render: Render;
}

/**
 * Alerts across several projects. `useAlerts` is per project and hooks cannot
 * be called in a loop, so each project gets one small component that reads its
 * query and hands the running list to the next; the last one renders
 * `children` with every project's result, in the order given.
 */
export function AlertsCollector({ projectIds, children }: { projectIds: string[]; children: Render }) {
  return <Level ids={projectIds} index={0} acc={[]} render={children} />;
}

function Level({ ids, index, acc, render }: LevelProps) {
  if (index >= ids.length) return <>{render(acc)}</>;
  return <Probe key={ids[index]} ids={ids} index={index} acc={acc} render={render} />;
}

function Probe({ ids, index, acc, render }: LevelProps) {
  const projectId = ids[index]!;
  const query = useAlerts(projectId);
  const result: ProjectAlerts = {
    projectId,
    loaded: query.data !== undefined,
    isPending: query.isPending,
    error: query.error,
    rules: query.data?.rules ?? [],
    events: query.data?.events ?? [],
  };
  return <Level ids={ids} index={index + 1} acc={[...acc, result]} render={render} />;
}
