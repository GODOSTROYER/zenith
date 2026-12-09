import { useState } from "react";

/**
 * Pull-to-refresh state for polled queries. The audit and approvals queries
 * refetch on a timer, so `isRefetching` would flash the spinner every few
 * seconds; this is true only while a refresh the user asked for is in flight.
 */
export function usePullRefresh(refetch: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = () => {
    setRefreshing(true);
    refetch()
      .catch(() => {
        /* each query's own error state reports it */
      })
      .finally(() => setRefreshing(false));
  };
  return { refreshing, onRefresh };
}
