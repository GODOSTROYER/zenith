/**
 * Next `Link`s that look like the kit's `Button` (primary / quiet, size md).
 * The kit has no link-button; these mirror `components/ui/button.tsx` VARIANTS
 * so a navigation stays an anchor (middle-click, prefetch) and still reads as
 * a button. Shared request: a `ButtonLink` in the kit.
 */
const BASE =
  "ui-button inline-flex h-10 items-center justify-center whitespace-nowrap rounded-ctl px-4 text-[14px] " +
  "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]";

export const PRIMARY_LINK = `${BASE} border border-transparent bg-signal font-semibold text-on-signal hover:bg-signal-strong`;

export const QUIET_LINK = `${BASE} border border-control-line bg-bg2 font-medium text-ink hover:border-line-strong hover:bg-inset`;

/** The quiet text links under a status card: "View deployment details", "Open canvas". */
export const TEXT_LINK =
  "inline-flex min-h-8 items-center rounded-ctl text-[13px] font-medium text-ink-mute underline-offset-4 hover:text-ink hover:underline [@media(pointer:coarse)]:min-h-11";
