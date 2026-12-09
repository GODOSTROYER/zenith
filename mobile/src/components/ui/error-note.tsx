import { CircleAlert } from "lucide-react-native";
import { View } from "react-native";

import type { ZenithError } from "@/lib/client/contract";
import { useTheme } from "@/theme";

import { Button } from "./button";
import { Surface } from "./surface";
import { Text } from "./text";

export interface ErrorNoteProps {
  error: Error | ZenithError | null | undefined;
  onRetry?: () => void;
  title?: string;
  /** label of the retry button (default "Try again") */
  retryLabel?: string;
}

/** An error with its fix. Errors name what to do next; never alarm styling for non-emergencies. */
export function ErrorNote({ error, onRetry, title, retryLabel = "Try again" }: ErrorNoteProps) {
  const t = useTheme();
  if (!error) return null;
  const fix = "fix" in error && typeof error.fix === "string" && error.fix ? error.fix : null;
  return (
    <Surface>
      <View accessibilityRole="alert" style={{ flexDirection: "row", gap: t.space.md }}>
        {/* 21pt box = the title's line height, so the glyph centres on the first line */}
        <View style={{ height: 21, justifyContent: "center" }}>
          <CircleAlert size={18} color={t.c.err} strokeWidth={1.8} />
        </View>
        <View style={{ flex: 1, gap: t.space.xs }}>
          <Text variant="bodyStrong" selectable>
            {title ?? "Something went wrong"}
          </Text>
          <Text variant="secondary" tone="mute" selectable>
            {error.message}
          </Text>
          {fix ? (
            <Text variant="secondary" selectable style={{ paddingTop: t.space.hair }}>
              {fix}
            </Text>
          ) : null}
          {onRetry ? <Button title={retryLabel} onPress={onRetry} variant="secondary" size="sm" style={{ alignSelf: "flex-start", marginTop: t.space.sm }} /> : null}
        </View>
      </View>
    </Surface>
  );
}
