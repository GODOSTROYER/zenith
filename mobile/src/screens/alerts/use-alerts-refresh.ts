import { useQueryClient } from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import { useCallback } from "react";

import { keys } from "@/lib/queries";

const SEPARATOR = "\n";

/**
 * Keeps the per-project alerts queries fresh for a screen that shows them
 * across projects, and returns a "refresh now" for pull-to-refresh and retry.
 *
 * `useAlerts` does not poll, and a tab stays mounted, so without this a count
 * of firing alerts would be whatever it was when the tab first opened. Stale
 * queries are refetched when the screen gains focus; pass `pollMs` to also
 * refetch on a timer while it stays focused (the web polls alerts every 20s).
 *
 * It only re-runs the queries the `useAlerts` hooks already own — no client call.
 */
export function useAlertsRefresh(projectIds: string[], options: { pollMs?: number } = {}) {
  const queryClient = useQueryClient();
  const idsKey = projectIds.join(SEPARATOR);
  const pollMs = options.pollMs;

  const refetch = useCallback(
    (onlyStale: boolean) =>
      Promise.all(
        (idsKey ? idsKey.split(SEPARATOR) : []).map((projectId) =>
          queryClient.refetchQueries({ queryKey: keys.alerts(projectId), type: "active", ...(onlyStale ? { stale: true } : null) }, { cancelRefetch: false }),
        ),
      ),
    [queryClient, idsKey],
  );

  useFocusEffect(
    useCallback(() => {
      void refetch(true);
      if (!pollMs) return;
      const timer = setInterval(() => void refetch(false), pollMs);
      return () => clearInterval(timer);
    }, [refetch, pollMs]),
  );

  return () => refetch(false);
}
