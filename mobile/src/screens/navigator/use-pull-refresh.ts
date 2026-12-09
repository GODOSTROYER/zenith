import { useState } from "react";

/**
 * Pull-to-refresh state. The queries behind these screens poll, so their
 * `isRefetching` would flash the spinner on every tick; this is true only
 * while a refresh the person asked for is in flight.
 */
export function usePullRefresh(refetch: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = () => {
    setRefreshing(true);
    refetch()
      .catch(() => {
        /* each query reports its own error state */
      })
      .finally(() => setRefreshing(false));
  };
  return { refreshing, onRefresh };
}
