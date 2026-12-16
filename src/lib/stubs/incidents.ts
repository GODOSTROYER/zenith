/**
 * Incident stubs — slice S9 (28 Incident details, 29 Review recovery), also
 * the canvas alert strip (05 "View incident") and 27.
 *
 * Alert events are real (`GET /api/projects/:id/alerts/events`) but carry no
 * node id, no plain impact sentence and no latency kind; the platform's
 * investigations live in another environment-id space. An incident here is
 * keyed by its alert event id, so "View incident" needs no lookup (alias
 * incidents.forAlert).
 */
import { readStub } from "./define";
import { EXAMPLE_NOW, minutesAgo } from "./example";

export interface Incident {
  /** the alert event id */
  id: string;
  environmentId?: string;
  /** node the alert names (add `nodeId?` to AlertEvent) */
  serviceId?: string;
  /** "API responses are slow" */
  title: string;
  /** "Visitors may wait longer for pages to load." */
  impact: string;
  status: "ongoing" | "resolved";
  since: string;
  resolvedAt?: string;
  simulated: boolean;
}

export interface IncidentAssessment {
  incidentId: string;
  /** "CPU reached 94% across three instances. A fourth could shorten the wait for visitors." */
  summary: string;
  evidence: string[];
  /** the fix the assessment points at, for 29's "Suggested" tag */
  suggestion?: { kind: "scale" | "restart" | "restore_revision"; serviceId?: string; replicasTo?: number };
  basis: "rules" | "investigation";
  simulated: boolean;
}

const get = readStub(
  {
    id: "incidents.get",
    kind: "read",
    summary:
      "An incident by alert event id: the service it concerns, a plain title and impact sentence, ongoing/resolved, since when, environment, simulated flag. Needs `nodeId?` on AlertEvent and latency kinds (alerts.thresholds). Alias: incidents.forAlert.",
    screens: ["28", "29", "05", "27"],
    replaceWith: "AlertEvent via GET /api/projects/:id/alerts/events (src/lib/alerts)",
    label: "Example incident — not from this environment",
  },
  (alertEventId: string, hints: { environmentId?: string; serviceId?: string; serviceName?: string; now?: string } = {}): Incident => {
    const name = hints.serviceName ?? "API";
    const label = name.length <= 3 ? name.toUpperCase() : name;
    return {
      id: alertEventId,
      ...(hints.environmentId ? { environmentId: hints.environmentId } : {}),
      ...(hints.serviceId ? { serviceId: hints.serviceId } : {}),
      title: `${label} responses are slow`,
      impact: "Visitors may wait longer for pages to load.",
      status: "ongoing",
      since: minutesAgo(hints.now ?? EXAMPLE_NOW, 6),
      simulated: true,
    };
  }
);

const assess = readStub(
  {
    id: "incidents.assess",
    kind: "read",
    summary:
      "Gimbal's assessment of an incident: a short summary, the evidence behind it (metrics, recent deployments, health changes) and the recovery option it suggests, from deterministic rules or the platform investigation — never a free-form model guess. Nearest: ops.investigate (failed deployments only). Alias: incidents.assessment.",
    screens: ["28", "29", "37"],
    replaceWith: "ops.investigate (src/lib/actions/defs/navigator.ts); platform investigate() (src/lib/incidents/investigate.ts)",
    label: "Gimbal can't assess this yet — example assessment",
  },
  (alertEventId: string, hints: { serviceId?: string; replicas?: number } = {}): IncidentAssessment => {
    const replicas = hints.replicas ?? 3;
    return {
      incidentId: alertEventId,
      summary: `CPU reached 94% across ${replicas === 3 ? "three" : replicas} instances. A ${replicas === 3 ? "fourth" : "new one"} could shorten the wait for visitors.`,
      evidence: ["CPU 94% for 6 minutes", "Response time p95 1.8 s, usually 96 ms", "No deployment in the last 15 minutes"],
      suggestion: { kind: "scale", ...(hints.serviceId ? { serviceId: hints.serviceId } : {}), replicasTo: replicas + 1 },
      basis: "rules",
      simulated: true,
    };
  }
);

export const incidents = { get, assess } as const;
