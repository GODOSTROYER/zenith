import { useState } from "react";

import { useMetrics } from "@/lib/queries";
import type { MetricRange, MetricSeries } from "@/lib/types";

export interface EnvironmentMetrics {
  /** series to draw; undefined until this environment's first answer arrives */
  series: MetricSeries[] | undefined;
  /** the range `series` was measured over (lags `range` while a new one loads) */
  shownRange: MetricRange;
  /** first load for this environment */
  pending: boolean;
  /** a new range or scope is loading; `series` still holds the previous one */
  updating: boolean;
  error: Error | null;
  refetch: () => Promise<unknown>;
}

/**
 * Metrics for one environment. `useMetrics` keeps the previous answer on
 * screen while the next loads, which is right for a range or scope change and
 * wrong for an environment change: staging's charts must never sit under a
 * production heading. This remembers which environment the last settled answer
 * belonged to and withholds anything else.
 */
export function useEnvironmentMetrics(environmentId: string | undefined, range: MetricRange, serviceId?: string): EnvironmentMetrics {
  const query = useMetrics(environmentId, range, serviceId);
  const [settled, setSettled] = useState<{ environmentId: string; range: MetricRange } | null>(null);

  const fresh = !!environmentId && !!query.data && !query.isPlaceholderData;
  if (fresh && (settled?.environmentId !== environmentId || settled.range !== range)) setSettled({ environmentId, range });

  const carriedOver = query.isPlaceholderData;
  const foreign = carriedOver && settled?.environmentId !== environmentId;
  return {
    series: foreign ? undefined : query.data,
    shownRange: carriedOver && settled ? settled.range : range,
    pending: query.isPending || foreign,
    updating: carriedOver && !foreign,
    error: query.error,
    refetch: query.refetch,
  };
}
