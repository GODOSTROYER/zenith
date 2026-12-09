import { ArrowDown } from "lucide-react-native";
import { memo, useEffect, useRef, useState, type ReactElement } from "react";
import { FlatList, Pressable, ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";

import { Icon, Text, type Tone } from "@/components/ui";
import { clock } from "@/lib/format";
import type { LogLine } from "@/lib/types";
import { useTheme } from "@/theme";

type Line = Pick<LogLine, "ts" | "message" | "level">;

/** Errors and warnings carry their status tone; ordinary output stays quiet so they stand out. */
const LEVEL_TONE: Record<LogLine["level"], Tone> = { error: "err", warn: "warn", info: "mute", debug: "faint" };

/** How close to the end still counts as "at the end", px. */
const END_SLOP = 24;
/** Height used when neither `height` nor a flex parent bounds the view. */
const MIN_HEIGHT = 160;

/**
 * The list always has a bounded height of its own, so it windows correctly even
 * inside a scrolling screen. Dropping the parent's scroll context tells React
 * Native so; without this it logs its nested-list warning on every mount.
 * (react-native-web has neither the context nor the warning.)
 */
const ParentScroll = ScrollView.Context as typeof ScrollView.Context | undefined;

const LogRow = memo(function LogRow({ line }: { line: Line }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: t.space.sm, paddingVertical: t.space.hair }}>
      <Text variant="monoSmall" tone="faint" tabular>
        {clock(line.ts)}
      </Text>
      <Text variant="monoSmall" tone={LEVEL_TONE[line.level] ?? "mute"} selectable accessibilityLabel={line.level === "error" || line.level === "warn" ? `${line.level}: ${line.message}` : undefined} style={{ flex: 1 }}>
        {line.message}
      </Text>
    </View>
  );
});

/**
 * Mono log lines with a time column. Virtualised, so hundreds of lines are
 * fine; long lines wrap; every line is selectable.
 *
 * Give it a `height`, or a flex parent to fill — it scrolls itself. With
 * `follow` it stays pinned to the newest line as lines arrive, lets go the
 * moment the reader scrolls up, and offers a way back to the latest line.
 */
export function LogView({ lines, follow = false, height, emptyLabel = "No log lines yet." }: { lines: Line[]; follow?: boolean; height?: number; emptyLabel?: string }) {
  const t = useTheme();
  const list = useRef<FlatList<Line>>(null);
  /** true while the view should stick to the end; only the reader scrolling up clears it */
  const pinned = useRef(true);
  const lastOffset = useRef(0);
  const [away, setAway] = useState(false);

  const toEnd = (animated: boolean) => {
    if (lines.length > 0) list.current?.scrollToEnd({ animated });
  };

  useEffect(() => {
    if (!follow) return;
    pinned.current = true;
    list.current?.scrollToEnd({ animated: false });
  }, [follow]);

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const fromEnd = contentSize.height - layoutMeasurement.height - contentOffset.y;
    // New lines grow the content but never move the offset backwards, so only a
    // real scroll up lets go; reaching the end again takes hold.
    if (fromEnd < END_SLOP) pinned.current = true;
    else if (contentOffset.y < lastOffset.current - 1) pinned.current = false;
    lastOffset.current = contentOffset.y;
    setAway(follow && !pinned.current);
  };

  const frame = [
    { backgroundColor: t.c.well, borderRadius: t.radius.control, borderCurve: "continuous" as const, overflow: "hidden" as const },
    height === undefined ? { flex: 1, minHeight: MIN_HEIGHT } : { height },
  ];

  if (lines.length === 0) {
    return (
      <View style={[frame, { alignItems: "center", justifyContent: "center", padding: t.space.lg }]}>
        <Text variant="secondary" tone="faint" align="center">
          {emptyLabel}
        </Text>
      </View>
    );
  }

  let body: ReactElement = (
    <FlatList
      ref={list}
      data={lines}
      keyExtractor={(_, index) => String(index)}
      renderItem={({ item }) => <LogRow line={item} />}
      contentContainerStyle={{ paddingHorizontal: t.space.md, paddingVertical: t.space.md }}
      onScroll={onScroll}
      scrollEventThrottle={32}
      onContentSizeChange={() => {
        if (follow && pinned.current) toEnd(false);
      }}
      onLayout={() => {
        if (follow && pinned.current) toEnd(false);
      }}
      nestedScrollEnabled
      initialNumToRender={40}
      maxToRenderPerBatch={40}
      windowSize={9}
      indicatorStyle={t.dark ? "white" : "black"}
    />
  );
  if (ParentScroll) body = <ParentScroll value={null}>{body}</ParentScroll>;

  return (
    <View role="log" aria-label="Log output" style={frame}>
      {body}
      {away ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Jump to the latest line"
          hitSlop={8}
          onPress={() => {
            pinned.current = true;
            setAway(false);
            toEnd(true);
          }}
          style={({ pressed }) => ({
            position: "absolute",
            right: t.space.sm,
            bottom: t.space.sm,
            flexDirection: "row",
            alignItems: "center",
            gap: t.space.xs,
            height: 32,
            paddingHorizontal: t.space.md,
            borderRadius: t.radius.pill,
            backgroundColor: t.c.overlay,
            borderWidth: 1,
            borderColor: t.c.rule,
            boxShadow: t.shadowRaised,
            opacity: pressed ? 0.7 : 1,
          })}>
          <Icon icon={ArrowDown} tone="mute" size={14} strokeWidth={2} />
          <Text variant="meta" tone="ink" style={{ fontFamily: t.font.uiSemi }}>
            Latest
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
