/**
 * Links that must look like the kit's `Button` (the kit has no `asChild`):
 * same height, radius, padding and tokens as `quiet` / `primary` at size md.
 * Local to the Usage routes; if a second route needs it, it becomes a shared request.
 */
export const QUIET_LINK =
  "inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-ctl border border-control-line bg-bg2 px-4 text-[14px] font-medium text-ink transition-colors hover:border-line-strong hover:bg-inset";

export const PRIMARY_LINK =
  "inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-ctl border border-transparent bg-signal px-4 text-[14px] font-semibold text-on-signal transition-colors hover:bg-signal-strong";

/** Accent text link ("New project", "Open canvas"). */
export const TEXT_LINK = "font-medium text-signal-text underline-offset-4 hover:underline";
