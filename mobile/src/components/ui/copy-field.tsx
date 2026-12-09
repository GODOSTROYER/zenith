import * as Clipboard from "expo-clipboard";
import { Check, Copy } from "lucide-react-native";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";

import { haptic } from "@/lib/haptics";
import { useTheme } from "@/theme";

import { IconButton } from "./icon-button";
import { Text } from "./text";
import { useToast } from "./toast";

// Addresses and ids have no spaces; native wraps them anywhere, the browser needs telling.
const WEB_BREAK = process.env.EXPO_OS === "web" ? ({ wordBreak: "break-all" } as object) : undefined;

export interface CopyFieldProps {
  label?: string;
  value: string;
  mono?: boolean;
  /** rendered after the copy button (an "open" IconButton) */
  trailing?: ReactNode;
  /** lines before the value truncates (default: wraps in full) */
  numberOfLines?: number;
}

/** A value worth copying (URL, id, connection string): label, selectable value, copy button with a toast. */
export function CopyField({ label, value, mono = true, trailing, numberOfLines }: CopyFieldProps) {
  const t = useTheme();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    let ok = false;
    try {
      ok = await Clipboard.setStringAsync(value);
    } catch {
      ok = false;
    }
    if (!ok) {
      toast.show({ title: "Could not copy", body: "Select the text and copy it by hand.", tone: "warn" });
      return;
    }
    haptic.tap();
    setCopied(true);
    toast.show({ title: "Copied" });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1600);
  };

  return (
    <View style={{ gap: t.space.sm }}>
      {label ? (
        <Text variant="label" tone="faint">
          {label}
        </Text>
      ) : null}
      <View
        style={{
          minHeight: 48,
          flexDirection: "row",
          alignItems: "center",
          gap: t.space.xs,
          paddingLeft: t.space.lg,
          paddingRight: t.space.sm,
          paddingVertical: t.space.sm,
          backgroundColor: t.c.well,
          borderRadius: t.radius.control,
          borderCurve: "continuous",
          borderWidth: 1,
          borderColor: t.c.rule,
        }}>
        <Text variant={mono ? "mono" : "body"} selectable numberOfLines={numberOfLines} style={[{ flex: 1, minWidth: 0 }, WEB_BREAK]}>
          {value}
        </Text>
        {/* The glyph confirms in place as well: a toast can be hidden, the button cannot. */}
        <IconButton icon={copied ? Check : Copy} label={label ? `Copy ${label}` : "Copy"} tone={copied ? "ok" : "mute"} size={18} onPress={copy} />
        {trailing}
      </View>
    </View>
  );
}
