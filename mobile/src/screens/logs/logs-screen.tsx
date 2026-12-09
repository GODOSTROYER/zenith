import * as Clipboard from "expo-clipboard";
import { Stack } from "expo-router";
import { Copy } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EnvChip, LogView, SimulatedChip } from "@/components/domain";
import { EmptyState, ErrorNote, FilterChips, IconButton, Input, Screen, Skeleton, Surface, Text, useToast } from "@/components/ui";
import { plural } from "@/lib/format";
import { haptic } from "@/lib/haptics";
import { useLogs, useProject } from "@/lib/queries";
import { pickEnvironment } from "@/lib/selection";
import { useTheme } from "@/theme";

import { FollowToggle } from "./follow-toggle";
import { countAtLeast, filterLines, linesAsText, oldestFirst, type LevelFilter } from "./log-lines";

const SKELETON_WIDTHS = ["92%", "64%", "78%", "55%", "88%", "70%", "40%", "83%"] as const;

/**
 * Logs — one service's lines in one environment. The controls sit in a fixed
 * header; the log fills everything below it and is the focal element. Follow
 * keeps loading new lines; `LogView` stays on the newest one, lets go when the
 * reader scrolls back, and offers its own way to the latest line again.
 */
export function LogsScreen({ projectId, environmentId, serviceId }: { projectId: string; environmentId?: string; serviceId?: string }) {
  const t = useTheme();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const [pickedService, setPickedService] = useState(serviceId);
  const [level, setLevel] = useState<LevelFilter>("all");
  const [query, setQuery] = useState("");
  const [follow, setFollow] = useState(true);

  const project = useProject(projectId);
  const services = project.data?.project.workingManifest.services ?? [];
  const service = services.find((item) => item.id === pickedService) ?? services[0];
  const environment = pickEnvironment(project.data?.environments ?? [], environmentId);

  const logs = useLogs(environment?.id, service?.id, { follow });
  const lines = oldestFirst(logs.data ?? []);
  const visible = filterLines(lines, level, query);
  const filtered = level !== "all" || query.trim() !== "";
  const simulated = lines.some((line) => line.simulated);

  // The log's foot rests above the home indicator and rides the keyboard's real frame (UI thread) while the
  // filter is focused, so its last line is never under the keyboard. Padding, because a list cannot be
  // shortened with a transform — the same thing a keyboard-avoiding view does.
  const { height: keyboard } = useReanimatedKeyboardAnimation();
  const restingPad = Math.max(insets.bottom, t.space.lg);
  const keyboardPad = t.space.sm;
  const footStyle = useAnimatedStyle(() => ({ paddingBottom: Math.max(restingPad, keyboardPad - keyboard.get()) }));

  const toggleFollow = () => {
    haptic.select();
    // Turning it on should show what is new now, not at the next tick.
    if (!follow) void logs.refetch();
    setFollow(!follow);
  };

  const clearFilters = () => {
    setLevel("all");
    setQuery("");
  };

  const copy = async () => {
    if (!service || !environment) return;
    haptic.tap();
    try {
      await Clipboard.setStringAsync(linesAsText(visible));
      toast.show({ title: `Copied ${plural(visible.length, "line")}`, body: `${service.name} · ${environment.name}${simulated ? " · simulated output" : ""}` });
    } catch {
      toast.show({ title: "Could not copy", body: "The clipboard is not available here. Select the lines in the log instead.", tone: "err" });
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: "Logs" }} />
      <Screen scroll={false} padded={false}>
        {project.isPending ? (
          <View style={{ flex: 1, paddingHorizontal: t.space.gutter, paddingTop: t.space.lg, gap: t.space.md }}>
            <Skeleton width="60%" height={34} radius={t.radius.pill} />
            <Skeleton width="75%" height={34} radius={t.radius.pill} />
            <Skeleton height={48} radius={t.radius.control} />
            <LogSkeleton />
          </View>
        ) : !project.data ? (
          <View style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.lg }}>
            <ErrorNote error={project.error} onRetry={() => void project.refetch()} title="This project could not be loaded" />
          </View>
        ) : !environment ? (
          <EmptyState title="No environments yet" body="This project has no environment to read logs from." />
        ) : !service ? (
          <EmptyState title="No services to read" body="This project's manifest has no services, so nothing writes logs." />
        ) : (
          <>
            <View style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.lg, paddingBottom: t.space.sm, gap: t.space.md }}>
              <FilterChips options={services.map((item) => ({ value: item.id, label: item.name }))} value={service.id} onChange={setPickedService} />
              <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.md }}>
                <View style={{ flex: 1 }}>
                  <FilterChips<LevelFilter>
                    options={[
                      { value: "all", label: "All" },
                      { value: "warn", label: "Warn+", count: logs.data ? countAtLeast(lines, "warn") : undefined },
                      { value: "error", label: "Error", count: logs.data ? countAtLeast(lines, "error") : undefined },
                    ]}
                    value={level}
                    onChange={setLevel}
                  />
                </View>
                <FollowToggle on={follow} onPress={toggleFollow} />
              </View>
              <Input
                value={query}
                onChangeText={setQuery}
                placeholder="Filter lines"
                accessibilityLabel="Filter log lines"
                mono
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                returnKeyType="done"
                clearButtonMode="while-editing"
              />
              <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm, minHeight: 32 }}>
                <EnvChip name={environment.name} envClass={environment.class} />
                {simulated ? <SimulatedChip /> : null}
                <Text variant="meta" tone="mute" tabular numberOfLines={1} accessibilityLiveRegion="polite" style={{ flex: 1 }}>
                  {!logs.data ? " " : filtered ? `${visible.length} of ${plural(lines.length, "line")}` : plural(lines.length, "line")}
                </Text>
                {visible.length > 0 ? <IconButton icon={Copy} label={`Copy ${plural(visible.length, "visible line")}`} tone="mute" onPress={copy} /> : null}
              </View>
            </View>

            <Animated.View style={[{ flex: 1, paddingHorizontal: t.space.gutter, gap: t.space.sm }, footStyle]}>
              {logs.data && logs.error ? (
                <Text variant="meta" tone="warn" selectable>
                  {`Could not load newer lines: ${logs.error.message} Showing the last lines loaded.`}
                </Text>
              ) : null}
              {!logs.data ? (
                logs.isPending ? (
                  <LogSkeleton />
                ) : (
                  <ErrorNote error={logs.error} onRetry={() => void logs.refetch()} title={`Logs for ${service.name} could not be loaded`} />
                )
              ) : lines.length === 0 ? (
                <EmptyState
                  title={`No logs yet for ${service.name}.`}
                  body={
                    !environment.deployedRevisionId
                      ? `Nothing is deployed to ${environment.name} yet.`
                      : follow
                        ? "New lines appear here as the service writes them."
                        : "Turn on Follow to watch for new lines."
                  }
                />
              ) : visible.length === 0 ? (
                <EmptyState title="No log lines match." body={`None of the ${plural(lines.length, "line")} loaded for ${service.name} pass these filters.`} action={{ label: "Clear filters", onPress: clearFilters }} />
              ) : (
                <LogView key={service.id} lines={visible} follow={follow} />
              )}
            </Animated.View>
          </>
        )}
      </Screen>
    </>
  );
}

/** The shape of a log while the first lines load. */
function LogSkeleton() {
  const t = useTheme();
  return (
    <Surface level="well" style={{ flex: 1, borderRadius: t.radius.control }}>
      {SKELETON_WIDTHS.map((width, index) => (
        <Skeleton key={index} width={width} height={12} />
      ))}
    </Surface>
  );
}
