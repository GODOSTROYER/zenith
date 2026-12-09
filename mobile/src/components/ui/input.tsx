import type { LucideIcon } from "lucide-react-native";
import { X } from "lucide-react-native";
import { use, useRef, useState, type ComponentRef, type ReactNode, type Ref } from "react";
import { Pressable, TextInput, View, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from "react-native";

import { useTheme } from "@/theme";

import { FieldContext } from "./row-context";

/** The instance a `ref` on `Input` receives (focus, blur, clear). */
export type InputHandle = ComponentRef<typeof TextInput>;

export interface InputProps extends TextInputProps {
  invalid?: boolean;
  mono?: boolean;
  /** leading glyph inside the field (a magnifier on search and filter fields) */
  icon?: LucideIcon;
  /** custom leading element inside the field — an alternative to `icon` */
  leading?: ReactNode;
  /** show a clear button while the field has text */
  clearable?: boolean;
  /** text style when the field has `icon` / `leading` / `clearable` (there `style` styles the field box) */
  inputStyle?: StyleProp<TextStyle>;
  ref?: Ref<InputHandle>;
}

/**
 * Inset control: darker than its surroundings, 16px text (no zoom on focus),
 * vermilion ring while focused. Inside a `Field` it inherits the label and the error state.
 */
export function Input({ invalid, mono, icon: Glyph, leading, clearable, inputStyle, style, onFocus, onBlur, onChangeText, editable, multiline, accessibilityLabel, value, defaultValue, ref, ...props }: InputProps) {
  const t = useTheme();
  const field = use(FieldContext);
  const inner = useRef<InputHandle | null>(null);
  const [focused, setFocused] = useState(false);
  const [typed, setTyped] = useState(defaultValue ?? "");
  const bad = invalid ?? field?.invalid ?? false;
  const locked = editable === false;
  const adorned = !!Glyph || !!leading || !!clearable;
  const text = value ?? typed;

  const setRef = (node: InputHandle | null) => {
    inner.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  };

  const box: ViewStyle = {
    minHeight: 48,
    borderRadius: t.radius.control,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: bad ? t.c.err : focused ? t.c.signal : t.c.controlRule,
    backgroundColor: t.c.well,
    // the ring: the 1px edge turns vermilion and a soft halo doubles it
    boxShadow: focused ? `0 0 0 3px ${bad ? t.c.errDim : t.c.signalDim}` : undefined,
  };
  const type: TextStyle = {
    color: locked ? t.c.inkFaint : t.c.ink,
    fontFamily: mono ? t.font.mono : t.font.ui,
    // 16px is the floor that stops iOS Safari zooming into a focused field; the type scale has no input step.
    fontSize: 16,
    // the browser's own focus outline would sit on top of ours ("none" is web-only, hence the cast)
    ...(process.env.EXPO_OS === "web" ? ({ outlineStyle: "none" } as object) : null),
  };

  const input = (
    <TextInput
      placeholderTextColor={t.c.inkGhost}
      selectionColor={t.c.signal}
      cursorColor={t.c.signal}
      accessibilityLabel={accessibilityLabel ?? field?.label}
      aria-invalid={bad || undefined}
      {...props}
      ref={setRef}
      value={value}
      defaultValue={defaultValue}
      editable={editable}
      multiline={multiline}
      onChangeText={(next) => {
        setTyped(next);
        onChangeText?.(next);
      }}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      style={
        adorned
          ? [type, { flex: 1, alignSelf: "stretch", paddingVertical: multiline ? t.space.md : 0, paddingHorizontal: 0 }, multiline && { textAlignVertical: "top" }, inputStyle]
          : [box, type, { paddingHorizontal: t.space.lg, paddingVertical: multiline ? t.space.md : 0 }, multiline && { textAlignVertical: "top" }, style]
      }
    />
  );

  if (!adorned) return input;

  const clear = () => {
    inner.current?.clear();
    setTyped("");
    onChangeText?.("");
    inner.current?.focus();
  };

  return (
    <View style={[box, { flexDirection: "row", alignItems: "center", gap: t.space.sm, paddingLeft: Glyph || leading ? t.space.md : t.space.lg, paddingRight: clearable ? t.space.sm : t.space.lg }, style as StyleProp<ViewStyle>]}>
      {leading ?? (Glyph ? <Glyph size={18} color={t.c.inkFaint} strokeWidth={1.75} /> : null)}
      {input}
      {clearable && text.length > 0 && !locked ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear text"
          onPress={clear}
          hitSlop={t.space.sm}
          style={({ pressed }) => ({ width: 28, height: 28, borderRadius: t.radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? t.c.press : "transparent" })}>
          <X size={16} color={t.c.inkFaint} strokeWidth={2} />
        </Pressable>
      ) : null}
    </View>
  );
}
