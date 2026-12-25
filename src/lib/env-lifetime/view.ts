/** Expiry in plain words, for every place that lists environments. No I/O; safe in the browser. */
import type { WorkspaceRole } from "@/lib/domain/roles";
import { environmentLifetime, type LifetimeEnvironment } from "./lifetime";

export interface LifetimeSummary {
  state: "active" | "expiring" | "expired" | "none";
  /** One short sentence: "Expires in 6 days." */
  text: string;
  /** The exact instant, when there is one. */
  at?: string;
  /** When the teardown review opened. Only for an expired environment. */
  reviewOpenedAt?: string;
}

const HOUR_MS = 3_600_000;
/** "6 days", "20 hours", "less than an hour". Rounded down, so it never promises more time than is left. */
export function roughDuration(ms: number): string {
  const hours = Math.floor(ms / HOUR_MS);
  if (hours < 1) return "less than an hour";
  if (hours < 48) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  return `${Math.floor(hours / 24)} days`;
}

export const utcMinute = (iso: string): string => `${iso.slice(0, 16).replace("T", " ")} UTC`;

export function lifetimeSummary(env: LifetimeEnvironment, now: number, reviewOpenedAt?: string): LifetimeSummary {
  const lifetime = environmentLifetime(env, now);
  if (lifetime.state === "none") return { state: "none", text: "No expiry date yet. Zenith sets one within a few minutes." };
  // An unreadable date counts as expired, exactly as it does when a deployment starts.
  if (lifetime.state === "invalid") return { state: "expired", text: "The expiry date could not be read, so it counts as expired.", reviewOpenedAt };
  const left = Date.parse(lifetime.at) - now;
  if (lifetime.state === "expired") return { state: "expired", at: lifetime.at, text: `Expired ${roughDuration(-left)} ago.`, reviewOpenedAt };
  return { state: lifetime.state, at: lifetime.at, text: `Expires in ${roughDuration(left)}.` };
}

/** What this person should do about it, or undefined when there is nothing to do. */
export function lifetimeNextStep(summary: LifetimeSummary, role: WorkspaceRole | "none"): string | undefined {
  const admin = role === "admin";
  if (summary.state === "expired") return admin ? "Tear it down, or extend it if you still need it." : "Ask an admin to tear it down or extend it.";
  if (summary.state === "expiring") return admin ? "Extend it if you still need it." : "Ask an admin to extend it if you still need it.";
  return undefined;
}
