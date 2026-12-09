import { RefreshControl, type RefreshControlProps } from "react-native";

import { useTheme } from "@/theme";

/**
 * The themed pull-to-refresh control for list-rooted screens:
 * `refreshControl={<ListRefreshControl {...usePullRefresh(query.refetch)} />}`.
 */
export function ListRefreshControl(props: RefreshControlProps) {
  const t = useTheme();
  return <RefreshControl tintColor={t.c.inkMute} colors={[t.c.signal]} progressBackgroundColor={t.c.overlay} {...props} />;
}
