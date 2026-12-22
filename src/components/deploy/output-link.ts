import type { Output } from "@/lib/domain/types";
import { rehearsalPreviewHref } from "@/lib/view/serving-address";

/** Absolute form of a local path, so what lands on the clipboard is a link. */
export function absoluteHref(value: string, origin?: string): string {
  const base = origin ?? (typeof window === "undefined" ? undefined : window.location.origin);
  if (!base) return value;
  try {
    return new URL(value, base).href;
  } catch {
    return value;
  }
}

/**
 * `true` simulated, `false` real, `undefined` not known yet.
 *
 * The output's own flag wins when the provider sets one; an absent flag means
 * the provider did not say, which is not the same as "real", so the
 * environment's provider decides. Unknown stays unknown — a panel that
 * renders "Open" while the answer is still loading has claimed a fake address
 * is real for as long as the fetch takes.
 */
export function isSimulated(
  output: Pick<Output, "simulated">,
  envSimulated: boolean | undefined
): boolean | undefined {
  return output.simulated ?? envSimulated;
}

/** An unverified reported host is display-only. Do not offer to copy it as an openable link. */
export function copyTarget(
  output: Output,
  deploymentId?: string,
  origin?: string
): { value: string; what: string } | undefined {
  if (output.kind !== "url" && output.kind !== "hostname") return { value: output.value, what: `the ${output.kind} value` };
  const href = rehearsalPreviewHref(output, deploymentId);
  return href ? { value: absoluteHref(href, origin), what: "the simulated preview link" } : undefined;
}
