import type { Deployment, Output } from "@/lib/domain/types";

/** Only the in-process engine produces same-origin rehearsal pages; workflow output is not one. */
export function rehearsalRunId(run: Pick<Deployment, "id" | "status" | "executor"> | undefined): string | undefined {
  return run?.status === "succeeded" && run.executor !== "workflow" ? run.id : undefined;
}

/**
 * A declared route, provider output, completed run or HTTP check is not a
 * receipt that this exact revision is serving. No public href can be derived
 * from today's snapshot. Only the app's own deployment-scoped rehearsal page
 * has a link contract. Construct its path locally; never forward a URL.
 */
export function rehearsalPreviewHref(output: Output, deploymentId?: string): string | undefined {
  const { targetId } = output;
  if (output.kind !== "url" || output.simulated !== true || !deploymentId || !targetId ||
      /[^a-zA-Z0-9_-]/.test(deploymentId) || /[^a-zA-Z0-9_-]/.test(targetId)) return;
  const href = `/preview/${deploymentId}/${targetId}`;
  return output.value === href ? href : undefined;
}

export type AddressState = "configured" | "reported" | "rehearsal";

export const addressStateLabel: Record<AddressState, string> = {
  configured: "Configured route · serving not verified",
  reported: "Reported address · serving not verified",
  rehearsal: "Simulated address · not published",
};

/** A short display identifier, not a navigation target. Never display credentials or query strings. */
export function reportedHost(output: Output): string | undefined {
  if (output.kind !== "url" && output.kind !== "hostname") return;
  let value = output.value;
  if (output.simulated === true && /^\/preview\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+$/.test(value)) {
    // Sandbox stores the internal preview path in value and the invented hostname in its label.
    const split = output.label.indexOf(" — ");
    if (split < 0) return;
    value = output.label.slice(split + 3);
  }
  if (!value || /[\s\\]/.test(value)) return;
  if (output.kind === "hostname" && !value.includes("://")) {
    if (/[/@?#]/.test(value)) return;
    value = `https://${value}`;
  }
  if (!/^https?:\/\/[^/]/i.test(value)) return;
  try {
    const url = new URL(value);
    if (!url.hostname || url.username || url.password) return;
    return url.host; // Provider paths can contain signed or sensitive identifiers.
  } catch {
    return;
  }
}
