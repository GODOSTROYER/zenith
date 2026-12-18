import type { CloudConnection, Environment } from "./types";

/** A preview is an explicit, reversible label on an isolated Sandbox.
 * Neither its name nor the presence of a deployed revision changes its lifetime. */
export const MAX_PREVIEW_REVIEW_HOURS = 168;
const HOUR_MS = 60 * 60 * 1000;

type Target = Pick<Environment, "class" | "connectionId" | "previewReviewAt" | "target">;
type Connection = Pick<CloudConnection, "id" | "provider" | "revokedAt">;

export function canReviewSandboxPreview(env: Target, connection: Connection | undefined): boolean {
  return env.class === "sandbox" &&
    (!env.target || env.target.provider === "sandbox") &&
    connection?.id === env.connectionId && connection.provider === "sandbox" &&
    !connection.revokedAt;
}

/** Accept only the canonical server-written instant, not a date-shaped guess. */
export function storedPreviewReviewAt(env: Pick<Environment, "previewReviewAt">): string | null {
  const at = env.previewReviewAt;
  if (!at) return null;
  const ms = Date.parse(at);
  return Number.isFinite(ms) && new Date(ms).toISOString() === at ? at : null;
}

export type PreviewLifetime =
  | { state: "persistent" }
  | { state: "scheduled" | "review_due"; at: string };

export function previewLifetime(env: Target, connection: Connection | undefined, now: number): PreviewLifetime {
  const at = canReviewSandboxPreview(env, connection) ? storedPreviewReviewAt(env) : null;
  if (!at) return { state: "persistent" };
  return { state: now >= Date.parse(at) ? "review_due" : "scheduled", at };
}

export const previewReviewDeadline = (hours: number, now: number): string =>
  new Date(now + hours * HOUR_MS).toISOString();
