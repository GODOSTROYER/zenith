/**
 * The product's status vocabulary: one mapping from a domain state to a tone
 * and a label, so a deployment or a health state reads the same on every screen.
 */
import type { StatusTone, Tone } from "@/components/ui";
import { titleCase } from "@/lib/format";
import type { DeploymentStatus, HealthState, ProviderAvailability } from "@/lib/types";

/** Tone for a deployment status. Brand vermilion never means success. */
export function deployTone(status: DeploymentStatus): StatusTone {
  if (status === "succeeded") return "ok";
  if (status === "failed") return "err";
  if (status === "awaiting_approval") return "warn";
  if (status === "cancelled" || status === "rolled_back") return "neutral";
  return "info";
}

const DEPLOY_LABEL: Record<DeploymentStatus, string> = {
  planning: "Planning",
  awaiting_approval: "Awaiting approval",
  applying: "Applying",
  verifying: "Verifying",
  succeeded: "Live",
  failed: "Failed",
  rolling_back: "Rolling back",
  rolled_back: "Rolled back",
  cancelled: "Cancelled",
};

export const deployLabel = (status: DeploymentStatus): string => DEPLOY_LABEL[status] ?? titleCase(status);

/** True while the engine is still working on the deployment — the only time anything pulses. */
export const isDeployInProgress = (status: DeploymentStatus): boolean =>
  status === "planning" || status === "applying" || status === "verifying" || status === "rolling_back";

export function healthTone(state: HealthState): StatusTone {
  return state === "healthy" ? "ok" : state === "degraded" ? "warn" : state === "down" ? "err" : "neutral";
}

export const healthLabel = (state: HealthState): string => (state === "not_deployed" ? "Not deployed" : titleCase(state));

const AVAILABILITY_LABEL: Record<ProviderAvailability, string> = {
  available: "Available",
  preview: "Preview",
  planned: "Planned",
  coming_later: "Coming later",
};

/** Providers are labelled honestly: Available / Preview / Planned / Coming later. */
export const availabilityLabel = (a: ProviderAvailability): string => AVAILABILITY_LABEL[a];

/** The text tone that matches a status tone (`neutral` has no text tone of its own). */
export const textTone = (tone: StatusTone): Tone => (tone === "neutral" ? "mute" : tone);
