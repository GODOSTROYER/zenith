/**
 * Zenith mobile tokens — the single source of visual truth.
 *
 * Colours mirror the web product tokens in `src/app/globals.css` (bg0–bg3,
 * ink, signal, status axis) so the phone and the workbench are one identity.
 * Names come from the product's world: `ground` is the page, `ink` is text,
 * `signal` is vermilion (an action or a proposed change — never success),
 * `nav` is the Navigator's violet and is used for nothing else.
 *
 * Never hardcode a colour, font size or spacing multiple outside this folder.
 */

export type ThemeName = "light" | "dark" | "amoled";
export type ThemePreference = ThemeName | "system";

export interface Palette {
  /** page ground */
  ground: string;
  /** app chrome: headers, tab bar */
  chrome: string;
  /** raised surface: grouped sections, cards */
  surface: string;
  /** overlay surface: sheets, menus, toasts */
  overlay: string;
  /** inset control fill: inputs, wells, code */
  well: string;
  /** hairline rule */
  rule: string;
  /** stronger rule: emphasis, diagram lines */
  ruleStrong: string;
  /** control boundary: inputs, switches, outlined buttons */
  controlRule: string;

  ink: string;
  inkMute: string;
  inkFaint: string;
  /** disabled text */
  inkGhost: string;

  /** vermilion — actions, focus, proposed changes */
  signal: string;
  signalStrong: string;
  onSignal: string;
  signalDim: string;

  /** Navigator identity only */
  nav: string;
  onNav: string;
  navDim: string;

  ok: string;
  warn: string;
  err: string;
  info: string;
  /** production environments carry this ring */
  prod: string;
  okDim: string;
  warnDim: string;
  errDim: string;
  infoDim: string;
  onDanger: string;

  /** pressed overlay for rows */
  press: string;
  /** scrim behind sheets */
  scrim: string;

  /** the sky (welcome, overview band, Live panel) — fixed in every theme */
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  skyGlow: string;
  onSky: string;
  onSkyMute: string;
}

const sky = {
  skyTop: "#0d0e11",
  skyMid: "#1c1720",
  skyHorizon: "#e65332",
  skyGlow: "#ffdcc4",
  onSky: "#f6f4ee",
  onSkyMute: "rgba(246,244,238,0.68)",
} as const;

const dark: Palette = {
  ground: "#22241f",
  chrome: "#282b24",
  surface: "#2c2f28",
  overlay: "#35382f",
  well: "#1c1e1a",
  rule: "#3d4037",
  ruleStrong: "#818575",
  controlRule: "#5a5e52",

  ink: "#f2f1e9",
  inkMute: "#b4b7ab",
  inkFaint: "#9a9d90",
  inkGhost: "#6f7267",

  signal: "#ff886c",
  signalStrong: "#ffa18b",
  onSignal: "#22241f",
  signalDim: "rgba(255,136,108,0.12)",

  nav: "#bca8ee",
  onNav: "#22241f",
  navDim: "rgba(188,168,238,0.13)",

  ok: "#84d5a5",
  warn: "#efc26e",
  err: "#ff8fbb",
  info: "#88c7e4",
  prod: "#efc26e",
  okDim: "rgba(132,213,165,0.12)",
  warnDim: "rgba(239,194,110,0.12)",
  errDim: "rgba(255,143,187,0.12)",
  infoDim: "rgba(136,199,228,0.12)",
  onDanger: "#22241f",

  press: "rgba(242,241,233,0.06)",
  scrim: "rgba(0,0,0,0.5)",
  ...sky,
};

const light: Palette = {
  ground: "#f4f3ee",
  chrome: "#eeeee6",
  surface: "#faf9f5",
  overlay: "#ffffff",
  well: "#ebeae3",
  rule: "#dcddd4",
  ruleStrong: "#818575",
  controlRule: "#b9bbb0",

  ink: "#20211f",
  inkMute: "#606259",
  inkFaint: "#686a60",
  inkGhost: "#a3a59b",

  signal: "#be3e25",
  signalStrong: "#a6321d",
  onSignal: "#ffffff",
  signalDim: "#f8eae3",

  nav: "#6552a0",
  onNav: "#ffffff",
  navDim: "rgba(101,82,160,0.08)",

  ok: "#287047",
  warn: "#855c13",
  err: "#932553",
  info: "#286b88",
  prod: "#855c13",
  okDim: "rgba(40,112,71,0.09)",
  warnDim: "rgba(133,92,19,0.09)",
  errDim: "rgba(147,37,83,0.08)",
  infoDim: "rgba(40,107,136,0.08)",
  onDanger: "#ffffff",

  press: "rgba(32,33,31,0.05)",
  scrim: "rgba(13,14,17,0.36)",
  ...sky,
};

/** AMOLED inherits Dark's brand and status colours; only surfaces change. */
const amoled: Palette = {
  ...dark,
  ground: "#000000",
  chrome: "#080908",
  surface: "#11130f",
  overlay: "#1a1d17",
  well: "#0b0c0a",
  rule: "#262a23",
  controlRule: "#747b6c",
  ink: "#e6e6df",
  scrim: "rgba(0,0,0,0.7)",
};

export const palettes: Record<ThemeName, Palette> = { light, dark, amoled };

/** 4-point grid. Screen gutter is `space.gutter`. */
export const space = {
  hair: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  gutter: 20,
  xl: 24,
  xxl: 32,
  xxxl: 40,
  huge: 56,
} as const;

/**
 * One radius scale. Pair every non-pill radius with `borderCurve: "continuous"`.
 * Concentric rule: outer = inner + padding.
 */
export const radius = {
  chip: 6,
  control: 12,
  card: 16,
  sheet: 28,
  pill: 999,
} as const;

/** Font families as loaded in the root layout (one file per weight). */
export const font = {
  ui: "Manrope_500Medium",
  uiRegular: "Manrope_400Regular",
  uiSemi: "Manrope_600SemiBold",
  uiBold: "Manrope_700Bold",
  serif: "InstrumentSerif_400Regular",
  serifItalic: "InstrumentSerif_400Regular_Italic",
  mono: "JetBrainsMono_400Regular",
  monoMedium: "JetBrainsMono_500Medium",
} as const;

/**
 * Named text styles (ratio ≈1.2 from a 15px body). Colour is applied by the
 * `Text` component from the active palette, not baked in here.
 */
export const type = {
  /** onboarding / hero display — Instrument Serif */
  display: { fontFamily: font.serif, fontSize: 44, lineHeight: 46, letterSpacing: -0.6 },
  /** page title — Instrument Serif */
  title: { fontFamily: font.serif, fontSize: 32, lineHeight: 36, letterSpacing: -0.3 },
  /** hero figure (a cost, a count) — serif, tabular */
  figure: { fontFamily: font.serif, fontSize: 40, lineHeight: 44, letterSpacing: -0.5 },
  section: { fontFamily: font.uiBold, fontSize: 20, lineHeight: 26, letterSpacing: -0.2 },
  heading: { fontFamily: font.uiSemi, fontSize: 17, lineHeight: 22, letterSpacing: -0.1 },
  bodyStrong: { fontFamily: font.uiSemi, fontSize: 15, lineHeight: 21 },
  body: { fontFamily: font.ui, fontSize: 15, lineHeight: 22 },
  secondary: { fontFamily: font.ui, fontSize: 13, lineHeight: 18 },
  meta: { fontFamily: font.ui, fontSize: 12, lineHeight: 16 },
  /** tracked caps label above a group or a figure */
  label: { fontFamily: font.uiSemi, fontSize: 11, lineHeight: 14, letterSpacing: 0.9, textTransform: "uppercase" },
  /** technical data: ids, revisions, costs, logs */
  mono: { fontFamily: font.mono, fontSize: 13, lineHeight: 18 },
  monoSmall: { fontFamily: font.mono, fontSize: 11.5, lineHeight: 16 },
  button: { fontFamily: font.uiSemi, fontSize: 15, lineHeight: 20 },
} as const;

export type TextVariant = keyof typeof type;

/** Durations in ms; easing curves live in `motion.ts`. */
export const duration = { press: 120, fast: 160, base: 240, slow: 380 } as const;

/** Depth strategy: rules + surface shifts. Shadows only on detached overlays. */
export const shadow = {
  overlay: {
    light: "0 8px 20px rgba(32,33,31,0.08), 0 24px 64px rgba(32,33,31,0.14)",
    dark: "0 8px 20px rgba(0,0,0,0.22), 0 24px 64px rgba(0,0,0,0.3)",
    amoled: "0 0 0 1px rgba(230,230,223,0.08), 0 16px 48px rgba(0,0,0,0.8)",
  },
  raised: {
    light: "0 2px 5px rgba(32,33,31,0.05), 0 10px 28px rgba(32,33,31,0.08)",
    dark: "0 2px 5px rgba(0,0,0,0.2), 0 10px 28px rgba(0,0,0,0.22)",
    amoled: "0 0 0 1px rgba(230,230,223,0.05), 0 8px 24px rgba(0,0,0,0.65)",
  },
} as const;

/** Minimum touch target. */
export const hit = 44;
