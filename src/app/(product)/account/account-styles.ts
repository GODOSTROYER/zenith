/**
 * Class strings the Account screens share. The kit's `Button` is a `<button>`
 * and has no link form, so navigations that read as buttons borrow its
 * geometry here (md: 40px, 6px corners, 14px semibold).
 */

/**
 * The scroll column of a document page whose direct children include the
 * `SectionNavigation`: that component observes its parent as the scroll root,
 * so the scrolling element itself carries `PageLayout width="document"`'s
 * 1072px column and gutters (20px phone, 32px from 640px) as padding.
 */
export const DOCUMENT_SCROLL_COLUMN =
  "h-full min-w-0 overflow-y-auto px-5 pt-5 pb-16 sm:px-[max(2rem,calc((100%-1072px)/2))] sm:pt-10";

const LINK_BUTTON_BASE =
  "inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-ctl px-4 text-[14px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

export const LINK_BUTTON_PRIMARY = `${LINK_BUTTON_BASE} border border-transparent bg-signal text-on-signal hover:bg-signal-strong`;

export const LINK_BUTTON_QUIET = `${LINK_BUTTON_BASE} border border-control-line bg-bg2 text-ink hover:border-line-strong hover:bg-inset`;

/** Accent text link (the kit's `Button variant="link"` look). */
export const TEXT_LINK =
  "rounded-ctl text-[14px] font-semibold text-signal-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
