import type { Deployment, DeploymentStep } from "@/lib/domain/types";

export type OverviewRecordedState = "none" | "loading" | "unavailable" | "known";
type Stage = "build" | "deploy" | "verify";
export interface OverviewAttemptEvidence {
  at?: string;
  timeKind: "attempt" | "verification";
  timeSource?: "step-ended" | "attempt-ended" | "attempt-started" | "attempt-created";
  httpStatus?: number;
  checkKind?: "readiness" | "health" | "verification" | "liveness" | "http";
  stage?: Stage;
  recordedState: OverviewRecordedState;
}
type Attempt = Pick<Deployment, "status" | "steps" | "createdAt" | "startedAt" | "endedAt">;
type Clock = number | string | Date;

// A date-only string, local zone, rollover date, unknown offset, or future time
// cannot support a historical label. Normalize accepted timestamp precision to UTC milliseconds.
export function recordedInstant(raw: unknown): number | undefined {
  if (typeof raw !== "string" || raw.length > 35 || raw.endsWith("-00:00")) return;
  const m = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:[Zz]|[+-](\d{2}):(\d{2}))$/.exec(raw);
  if (!m) return;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1] ||
      hour > 23 || minute > 59 || second > 59 || Number(m[7] ?? 0) > 23 || Number(m[8] ?? 0) > 59) return;
  const time = Date.parse(raw);
  return Number.isFinite(time) ? time : undefined;
}

function stageOf(step?: DeploymentStep): Stage | undefined {
  switch (step?.phase) {
    case "prepare": return "build";
    case "provision": case "release": return "deploy";
    case "verify": return "verify";
  }
}

/** Extract a number only from a complete, known verification-check sentence.
 * A loose HTTP code in a job, URL, provider error or unrelated step isn't a probe result. */
function verificationHttp(error?: string): { status: number; kind: NonNullable<OverviewAttemptEvidence["checkKind"]> } | undefined {
  if (typeof error !== "string" || error.length > 100) return;
  const match = /^(?:(?:readiness|health|verification|HTTPS?) (?:check|probe)|GET \/(?:healthz?|readyz?|readiness|livez?)) (?:returned|responded with) HTTP(?:\/[123](?:\.[01])?)? ([45]\d{2})\.?$/i.exec(error.trim());
  if (!match) return;
  const sentence=match[0].toLowerCase();
  const kind=sentence.startsWith("readiness ") || sentence.startsWith("get /ready") || sentence.startsWith("get /readiness") ? "readiness"
      : sentence.startsWith("health ") || sentence.startsWith("get /health") ? "health"
      : sentence.startsWith("get /live") ? "liveness"
      : sentence.startsWith("verification ") ? "verification" : "http";
  return {status:Number(match[1]),kind};
}

export function overviewAttemptEvidence(deployment: Attempt, recordedState: OverviewRecordedState, now: Clock = Date.now()): OverviewAttemptEvidence {
  const clock = typeof now === "string" ? recordedInstant(now) : now instanceof Date ? now.getTime() : now;
  const stamp = (raw: unknown) => {
    const t = recordedInstant(raw);
    return t !== undefined && clock !== undefined && Number.isFinite(clock) && t <= clock ? t : undefined;
  };
  const result: OverviewAttemptEvidence = { timeKind: "attempt", recordedState };
  // phaseState may infer a stopped *phase* from nonterminal steps. That must not
  // become a named failure or an HTTP result that no step actually recorded.
  const failed = deployment.status === "failed" && Array.isArray(deployment.steps)
    ? deployment.steps.filter(s => s?.status === "failed") : [];
  const sane = failed.every(s => Number.isSafeInteger(s.seq) && s.seq >= 0);
  const ordered = sane ? [...failed].sort((a, b) => a.seq - b.seq) : [];
  const first = ordered.length && ordered[0]?.seq !== ordered[1]?.seq ? ordered[0] : undefined;
  const stage = stageOf(first);
  if (stage) result.stage = stage;
  if (stage === "verify") {
    const probe = verificationHttp(first?.error);
    if(probe) {result.httpStatus=probe.status;result.checkKind=probe.kind;}
  }
  const requested = stamp(deployment.createdAt);
  const runStart = stamp(deployment.startedAt);
  const start = runStart !== undefined && (requested === undefined || runStart >= requested) ? runStart : undefined;
  const runEnd = stamp(deployment.endedAt);
  const end = runEnd !== undefined && runEnd >= (start ?? requested ?? -Infinity) ? runEnd : undefined;
  const stepStart = stamp(first?.startedAt), stepEnd = stamp(first?.endedAt);
  const time = stage && stepEnd !== undefined && stepEnd >= Math.max(start ?? -Infinity, requested ?? -Infinity, stepStart ?? -Infinity) && stepEnd <= (end ?? Infinity)
    ? {ms: stepEnd, source: "step-ended" as const, kind: stage === "verify" ? "verification" as const : "attempt" as const}
    : end !== undefined ? {ms: end, source: "attempt-ended" as const}
    : start !== undefined ? {ms: start, source: "attempt-started" as const}
    : requested !== undefined ? {ms: requested, source: "attempt-created" as const} : undefined;
  if (time) {
    result.at = new Date(time.ms).toISOString();
    result.timeSource = time.source;
    result.timeKind = time.kind ?? "attempt";
  }
  return result;
}
