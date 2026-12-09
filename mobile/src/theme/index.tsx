import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";

import { duration, font, hit, palettes, radius, shadow, space, type, type Palette, type ThemeName, type ThemePreference } from "./tokens";

export * from "./tokens";
export * from "./motion";

/** Same key the web uses in localStorage, so the preference reads the same. */
const STORAGE_KEY = "zenith-theme";
const PREFERENCES: ThemePreference[] = ["light", "dark", "amoled", "system"];

export interface Theme {
  name: ThemeName;
  /** true for dark and amoled */
  dark: boolean;
  c: Palette;
  space: typeof space;
  radius: typeof radius;
  font: typeof font;
  type: typeof type;
  duration: typeof duration;
  hit: number;
  shadowOverlay: string;
  shadowRaised: string;
}

interface ThemeContextValue {
  theme: Theme;
  preference: ThemePreference;
  setPreference: (next: ThemePreference) => void;
}

function build(name: ThemeName): Theme {
  return {
    name,
    dark: name !== "light",
    c: palettes[name],
    space,
    radius,
    font,
    type,
    duration,
    hit,
    shadowOverlay: shadow.overlay[name],
    shadowRaised: shadow.raised[name],
  };
}

const themes: Record<ThemeName, Theme> = { light: build("light"), dark: build("dark"), amoled: build("amoled") };

const ThemeContext = createContext<ThemeContextValue>({
  theme: themes.dark,
  preference: "system",
  setPreference: () => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>("system");

  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((stored) => {
        if (alive && stored && (PREFERENCES as string[]).includes(stored)) setPreferenceState(stored as ThemePreference);
      })
      .catch(() => {
        /* storage is optional; System stays in effect */
      });
    return () => {
      alive = false;
    };
  }, []);

  const value = useMemo<ThemeContextValue>(() => {
    const resolved: ThemeName = preference === "system" ? (system === "light" ? "light" : "dark") : preference;
    return {
      theme: themes[resolved],
      preference,
      setPreference: (next) => {
        setPreferenceState(next);
        AsyncStorage.setItem(STORAGE_KEY, next).catch(() => {});
      },
    };
  }, [preference, system]);

  return <ThemeContext value={value}>{children}</ThemeContext>;
}

/** The active theme: `const t = useTheme(); t.c.ink, t.space.lg, t.radius.card`. */
export function useTheme(): Theme {
  return use(ThemeContext).theme;
}

export function useThemePreference() {
  const { preference, setPreference } = use(ThemeContext);
  return { preference, setPreference };
}
