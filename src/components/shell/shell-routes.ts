/**
 * Pathname → chrome, as one declarative table (PLAN §4.3).
 *
 * Pages never render chrome. The product layout asks `resolveShell()` which
 * bar a route gets — workspace (with or without the centre tabs), project
 * (with or without the toolbar) or focused — and pages contribute controls
 * only through the slots in `slots.tsx`. Pure: no React, no window.
 *
 * Rules are checked in order and the first match wins. Patterns are segment
 * patterns: `*` is exactly one segment, a trailing `**` is zero or more.
 */

export type ShellMode =
  | { level: "workspace"; tabs: boolean; back?: { href: string; label: string } }
  | { level: "project"; toolbar: boolean } // toolbar=false → focused flow
  | { level: "focused"; back?: { href: string; label: string }; close?: string };

/** How a Settings sub-page is framed: with the sub-navigation, or as a drawn document page. */
export type SettingsFrame = "nav" | "document";

interface ShellRule {
  pattern: string;
  /** the mode, or a function of the captured `*` segments (raw, still encoded) */
  mode: ShellMode | ((captures: string[]) => ShellMode);
  /** Settings sub-pages: whether the Settings sub-navigation frames the page */
  settings?: SettingsFrame;
}

const SETTINGS_BACK = { href: "/workspace", label: "Settings" } as const;

/**
 * The table. Order matters: specific patterns precede their parents.
 * Every route in PLAN §3 and §3a has a row (or falls under one).
 */
export const SHELL_RULES: readonly ShellRule[] = [
  /* -------------------------- focused, workspace level -------------------------- */
  { pattern: "/projects/new/**", mode: { level: "focused", back: { href: "/overview", label: "Projects" } } },
  { pattern: "/invite/**", mode: { level: "focused" } },
  { pattern: "/agent/link/**", mode: { level: "focused" } },
  { pattern: "/account/mfa/**", mode: { level: "focused", back: { href: "/account", label: "Account" } } },
  { pattern: "/apps/accept/**", mode: { level: "focused" } },

  /* --------------------------- focused, project level --------------------------- */
  // 34 Cloud accounts is drawn with a ✕ that returns to the project's canvas.
  { pattern: "/p/*/cloud-accounts/**", mode: ([slug]) => ({ level: "focused", close: `/p/${slug}` }) },
  { pattern: "/p/*/setup/**", mode: { level: "project", toolbar: false } },
  { pattern: "/p/*/simulate", mode: { level: "focused" } },
  { pattern: "/p/*/plan/**", mode: { level: "project", toolbar: false } },
  { pattern: "/p/*/draft/**", mode: { level: "project", toolbar: false } },

  /* ------------------------------- project level ------------------------------- */
  { pattern: "/p/*/**", mode: { level: "project", toolbar: true } },

  /* ------------------------ workspace level, with tabs ------------------------ */
  { pattern: "/overview", mode: { level: "workspace", tabs: true } },
  { pattern: "/usage", mode: { level: "workspace", tabs: true } },
  { pattern: "/workspace", mode: { level: "workspace", tabs: true } },

  /* ---------------------- workspace sub-pages, no tabs ---------------------- */
  { pattern: "/usage/billing", mode: { level: "workspace", tabs: false, back: { href: "/usage", label: "Usage" } } },
  {
    pattern: "/usage/billing/*/**",
    mode: { level: "workspace", tabs: false, back: { href: "/usage/billing", label: "Usage & billing" } },
  },
  { pattern: "/usage/**", mode: { level: "workspace", tabs: false, back: { href: "/usage", label: "Usage" } } },
  { pattern: "/overview/**", mode: { level: "workspace", tabs: false, back: { href: "/overview", label: "Projects" } } },

  /* Settings: the drawn document pages (30, 43, 44) stand alone with "← Settings". */
  { pattern: "/workspace/team/**", mode: { level: "workspace", tabs: false, back: SETTINGS_BACK }, settings: "document" },
  { pattern: "/workspace/approvals/**", mode: { level: "workspace", tabs: false, back: SETTINGS_BACK }, settings: "document" },
  { pattern: "/workspace/audit/**", mode: { level: "workspace", tabs: false, back: SETTINGS_BACK }, settings: "document" },
  /* …every other Settings sub-page sits beside the Settings sub-navigation. */
  { pattern: "/workspace/**", mode: { level: "workspace", tabs: false }, settings: "nav" },
  { pattern: "/integrations/**", mode: { level: "workspace", tabs: false }, settings: "nav" },
  { pattern: "/platform/**", mode: { level: "workspace", tabs: false }, settings: "nav" },

  /* Reached from the avatar menu. */
  { pattern: "/account/**", mode: { level: "workspace", tabs: false } },
  { pattern: "/apps/**", mode: { level: "workspace", tabs: false } },
  { pattern: "/guide/**", mode: { level: "workspace", tabs: false, back: { href: "/overview", label: "Projects" } } },
];

/** What an unknown product route gets: the workspace bar, no tabs. */
const FALLBACK: ShellMode = { level: "workspace", tabs: false };

function segments(pathname: string): string[] {
  return (pathname.split(/[?#]/, 1)[0] ?? "").split("/").filter(Boolean);
}

/** Match `pattern` against `path`; returns the `*` captures or null. */
function match(pattern: string, path: string[]): string[] | null {
  const parts = segments(pattern);
  const captures: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part === "**") return i === parts.length - 1 ? captures : null;
    const seg = path[i];
    if (seg === undefined) return null;
    if (part === "*") captures.push(seg);
    else if (part !== seg) return null;
  }
  return parts.length === path.length ? captures : null;
}

function find(pathname: string): { rule: ShellRule; captures: string[] } | undefined {
  const path = segments(pathname);
  for (const rule of SHELL_RULES) {
    const captures = match(rule.pattern, path);
    if (captures) return { rule, captures };
  }
  return undefined;
}

/** The chrome for a pathname. Query and hash are ignored. */
export function resolveShell(pathname: string): ShellMode {
  const found = find(pathname);
  if (!found) return FALLBACK;
  const { rule, captures } = found;
  return typeof rule.mode === "function" ? rule.mode(captures) : rule.mode;
}

/**
 * Whether a route is a Settings sub-page, and how it is framed: "nav" puts the
 * Settings sub-navigation beside it, "document" is a drawn full-width page with
 * a "← Settings" back link (30, 43, 44). Undefined for every other route.
 */
export function settingsFrame(pathname: string): SettingsFrame | undefined {
  return find(pathname)?.rule.settings;
}
