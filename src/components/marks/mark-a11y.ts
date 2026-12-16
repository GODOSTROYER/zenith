/**
 * Shared by every mark: one rule for the accessible name, one for dark themes.
 *
 * A mark is decorative unless the caller names it — a mark beside a visible
 * label ("Postgres") must not be announced twice.
 */

/** Props that name the mark (`title` given) or hide it from assistive tech. */
export function markA11y(title: string | undefined, element: "img" | "svg"): Record<string, string | boolean> {
  if (element === "img") return title ? {} : { "aria-hidden": true };
  return title ? { role: "img", "aria-label": title } : { "aria-hidden": true, focusable: "false" };
}

/**
 * Dark ink marks (Next.js, GitHub) turn light in Dark and AMOLED, exactly as
 * the dark frames draw them. Light is the only theme set by attribute
 * (`data-theme="light"`); the root default is dark.
 */
export const MONO_INVERT_IN_DARK = "invert [[data-theme=light]_&]:invert-0";

/**
 * For a coloured mark with dark ink in it (the AWS wordmark): invert the
 * lightness and turn the hue back, so the ink reads light and the accent keeps
 * its colour.
 */
export const COLOR_INVERT_IN_DARK =
  "invert hue-rotate-180 [[data-theme=light]_&]:invert-0 [[data-theme=light]_&]:hue-rotate-0";
