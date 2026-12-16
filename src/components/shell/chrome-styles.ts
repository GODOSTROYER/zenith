/**
 * Class strings shared by the chrome's own controls, so the top bar, the
 * toolbar and their popovers draw one control the same way everywhere.
 */

/** A bordered bar button: Share, Ask Gimbal, Connect services (01, 05). */
export const BAR_BUTTON =
  "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-ctl border border-control-line bg-bg2 px-4 " +
  "text-[14px] font-medium text-ink outline-none transition-colors duration-[var(--dur-fast)] " +
  "[transition-timing-function:var(--ease-swift)] hover:border-line-strong hover:bg-inset " +
  "focus-visible:ring-2 focus-visible:ring-focus [@media(pointer:coarse)]:h-11";

/** A square, frameless icon button in the bar: theme, ✕, phone icons (01). */
export const BAR_ICON =
  "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-ctl text-ink-mute outline-none " +
  "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)] " +
  "hover:bg-inset hover:text-ink focus-visible:ring-2 focus-visible:ring-focus " +
  "[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11";

/** The framed groups of the project toolbar: hosting, view tabs, cost (05). */
export const TOOLBAR_GROUP = "flex h-[42px] items-center rounded-ctl border border-control-line bg-bg2";
