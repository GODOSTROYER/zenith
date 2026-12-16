/**
 * Notices stubs — slice S5 (07 Overview "Startup warning cleared").
 *
 * The pieces exist (resolved `AlertEvent`s with `resolvedAt`/`resolvedReason`,
 * logsim `HealthEvent` transitions) but nothing picks the one recent, cleared
 * event worth telling the person about, or links it to a log entry.
 */
import { readStub } from "./define";
import { EXAMPLE_NOW, minutesAgo } from "./example";
import { EXAMPLE_WARNING_ENTRY } from "./logs";

export interface Notice {
  id: string;
  /** "Startup warning cleared" */
  title: string;
  /** "The API cache warmed up in one second." */
  body: string;
  at: string;
  /** where "View log entry →" goes */
  link: { kind: "log" | "deployment" | "alert"; id: string; label: string };
  simulated: boolean;
}

const latest = readStub(
  {
    id: "notices.latest",
    kind: "read",
    summary:
      "The most recent cleared warning for an environment worth showing on Overview — a resolved alert event or a health transition back to ok — with a one-line body and a link to the log entry, deployment or alert behind it; null when there is nothing recent. Inherits the simulated flag of its source.",
    screens: ["07"],
    replaceWith: "resolved AlertEvent (GET /api/projects/[id]/alerts) + logsim HealthEvent history (src/lib/logsim)",
    label: "Example notice — not from this environment",
  },
  (environmentId: string, hints: { now?: string } = {}): Notice | null => ({
    id: `notice-${environmentId}`,
    title: "Startup warning cleared",
    body: "The API cache warmed up in one second.",
    at: minutesAgo(hints.now ?? EXAMPLE_NOW, 16),
    link: { kind: "log", id: EXAMPLE_WARNING_ENTRY, label: "View log entry" },
    simulated: true,
  })
);

export const notices = { latest } as const;
