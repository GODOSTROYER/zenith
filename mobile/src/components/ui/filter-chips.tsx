import { ScrollView, Text as RNText, type StyleProp, type TextStyle, type ViewStyle } from "react-native";

import { haptic } from "@/lib/haptics";
import { useTheme } from "@/theme";

import { a11yState } from "./a11y";
import { AnimatedPressable, usePressScale } from "./press";
import { StatusDot } from "./status-dot";
import { useStatusColors, type StatusTone } from "./tone";

export interface FilterChipOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  /** marks the option on the status axis (production = "prod"): a leading dot, and the chip takes the tone when selected */
  tone?: StatusTone;
}

export interface FilterChipsProps<T extends string> {
  options: FilterChipOption<T>[];
  value: T;
  onChange: (next: T) => void;
  /** run edge to edge inside a padded `Screen`: cancels the screen gutter and pads the content by it instead */
  bleed?: boolean;
  /** style of the scroller itself */
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
}

/** Horizontally scrolling single-select filter chips. Fires `haptic.select()` itself on change. */
export function FilterChips<T extends string>({ options, value, onChange, bleed, style, contentContainerStyle }: FilterChipsProps<T>) {
  const t = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={[{ flexGrow: 0 }, bleed && { marginHorizontal: -t.space.gutter }, style]}
      contentContainerStyle={[{ gap: t.space.sm, alignItems: "center" }, bleed && { paddingHorizontal: t.space.gutter }, contentContainerStyle]}>
      {options.map((option) => (
        <FilterChip
          key={option.value}
          option={option}
          selected={option.value === value}
          onPress={() => {
            if (option.value === value) return;
            haptic.select();
            onChange(option.value);
          }}
        />
      ))}
    </ScrollView>
  );
}

function FilterChip<T extends string>({ option, selected, onPress }: { option: FilterChipOption<T>; selected: boolean; onPress: () => void }) {
  const t = useTheme();
  const press = usePressScale();
  const toned = useStatusColors(option.tone ?? "neutral");
  const hasTone = !!option.tone && option.tone !== "neutral";
  // Selected: ink on the page — unless the option carries a tone, which it then wears.
  const bg = selected ? (hasTone ? toned.bg : t.c.ink) : "transparent";
  const edge = selected ? (hasTone ? toned.fg : t.c.ink) : t.c.controlRule;
  const fg = selected ? (hasTone ? toned.fg : t.c.ground) : t.c.inkMute;
  const label: TextStyle = { ...(t.type.secondary as TextStyle), fontFamily: t.font.uiSemi, color: fg };
  return (
    <AnimatedPressable
      accessibilityRole="button"
      accessibilityLabel={option.count === undefined ? option.label : `${option.label}, ${option.count}`}
      {...a11yState({ selected })}
      onPress={onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      // 34pt chip: the slop completes the 44pt target without reaching its neighbours
      hitSlop={{ top: t.space.xs + t.space.hair, bottom: t.space.xs + t.space.hair }}
      style={[
        {
          minHeight: 34,
          paddingHorizontal: t.space.md,
          borderRadius: t.radius.pill,
          borderWidth: 1,
          borderColor: edge,
          backgroundColor: bg,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: t.space.xs + t.space.hair,
          opacity: press.pressed && press.reduced ? 0.8 : 1,
        },
        press.scaleStyle,
      ]}>
      {hasTone ? <StatusDot tone={option.tone} size={6} /> : null}
      <RNText numberOfLines={1} style={label}>
        {option.label}
      </RNText>
      {option.count === undefined ? null : (
        <RNText numberOfLines={1} style={[label, { fontFamily: t.font.ui, fontVariant: ["tabular-nums"], opacity: 0.7 }]}>
          {option.count}
        </RNText>
      )}
    </AnimatedPressable>
  );
}
