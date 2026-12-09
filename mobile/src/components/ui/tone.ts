import { useTheme, type Palette } from "@/theme";

/** Text / icon colour roles. `mute` → `faint` → `ghost` step down the hierarchy. */
export type Tone = "ink" | "mute" | "faint" | "ghost" | "signal" | "ok" | "warn" | "err" | "info" | "nav" | "prod" | "onSignal" | "onSky" | "onSkyMute";

/** The status axis (separate from brand). `signal` = action / proposed, `nav` = Navigator only, `prod` = production. */
export type StatusTone = "ok" | "warn" | "err" | "info" | "signal" | "nav" | "prod" | "neutral";

export function toneColor(c: Palette, tone: Tone): string {
  switch (tone) {
    case "mute":
      return c.inkMute;
    case "faint":
      return c.inkFaint;
    case "ghost":
      return c.inkGhost;
    case "signal":
      return c.signal;
    case "ok":
      return c.ok;
    case "warn":
      return c.warn;
    case "err":
      return c.err;
    case "info":
      return c.info;
    case "nav":
      return c.nav;
    case "prod":
      return c.prod;
    case "onSignal":
      return c.onSignal;
    case "onSky":
      return c.onSky;
    case "onSkyMute":
      return c.onSkyMute;
    default:
      return c.ink;
  }
}

export function statusColors(c: Palette, tone: StatusTone): { fg: string; bg: string } {
  switch (tone) {
    case "ok":
      return { fg: c.ok, bg: c.okDim };
    case "warn":
      return { fg: c.warn, bg: c.warnDim };
    case "prod":
      return { fg: c.prod, bg: c.warnDim };
    case "err":
      return { fg: c.err, bg: c.errDim };
    case "info":
      return { fg: c.info, bg: c.infoDim };
    case "signal":
      return { fg: c.signal, bg: c.signalDim };
    case "nav":
      return { fg: c.nav, bg: c.navDim };
    default:
      return { fg: c.inkMute, bg: c.press };
  }
}

/** Foreground + dim background for a status tone. */
export function useStatusColors(tone: StatusTone): { fg: string; bg: string } {
  const { c } = useTheme();
  return statusColors(c, tone);
}
