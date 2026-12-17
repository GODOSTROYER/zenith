/**
 * The live log the deployment page shows (15 / 15b / 15c, 50 state 3).
 *
 * The engine's log is provider-native ("rollout web: surge 1, maxUnavailable 0").
 * The design reads as plain narration ("Received revision 3", "Preparing
 * release"), so this selector synthesises one friendly line when each step
 * starts and when it finishes, from the step's own title, plus a line when a
 * design group (Build / Deploy / Verify) completes. The provider's `info`
 * lines are already written for people and are kept; its `provider` lines
 * are kept behind the "Raw" toggle (`raw: true`), never dropped.
 *
 * Reads: `DeploymentStep` (`seq`, `phase`, `title`, `status`, `startedAt`,
 * `endedAt`), `log` events (`ts`, `stepId`, `line`, `stream`), and the
 * deployment's `startedAt` for the `mm:ss` offsets. Pure.
 */
import type { DeploymentStep } from "@/lib/domain/types";
import type { DeployPhaseKey } from "./deploy-phases";

/** One `log` event from `/api/deployments/:id/events`, as the run hook keeps it. */
export interface RunLogLine {
  seq: number;
  ts: string;
  stepId: string;
  stream: "info" | "provider";
  line: string;
}

export type NarratedStream = "step" | "info" | "provider";

export interface NarratedLine {
  /** stable React key */
  key: string;
  ts: string;
  /** milliseconds since the deployment started (never negative) */
  offsetMs: number;
  /** the design group the line belongs to: the "build / deploy / verify" tag */
  phase?: DeployPhaseKey;
  text: string;
  stream: NarratedStream;
  /** `err` for a failed step, `ok` for a finished group */
  tone?: "err" | "ok";
}

export interface NarrateOptions {
  /** `Deployment.startedAt` (else `createdAt`): offsets count from here */
  startedAt?: string;
  /** the revision being deployed: adds "Received revision N" at the start */
  revisionNumber?: number;
  /** include the provider's raw lines */
  raw?: boolean;
  /** group 1 is "Prepare" on a rollback; changes the group-finished wording */
  rollback?: boolean;
}

const GROUP: Record<DeploymentStep["phase"], DeployPhaseKey> = {
  prepare: "build",
  provision: "deploy",
  release: "deploy",
  verify: "verify",
};

const GROUP_DONE: Record<DeployPhaseKey, string> = {
  build: "Build ready",
  deploy: "Services started",
  verify: "All health checks passed",
};

/** same-instant ordering: a step finishing, its group closing, the next step starting, then that step's lines */
const RANK = { start: 0, finish: 1, group: 2, step: 3, log: 4 } as const;

const ms = (iso: string | undefined): number | undefined => {
  if (!iso) return undefined;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : undefined;
};

interface Draft extends NarratedLine {
  at: number;
  rank: number;
  order: number;
}

/** `mm:ss` from milliseconds (hours fold into minutes: "75:02"). */
export function clock(offsetMs: number): string {
  const total = Math.max(0, Math.floor(offsetMs / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * Friendly lines for a deployment, oldest first. `raw` adds the provider
 * lines in place. Steps that never started produce nothing.
 */
export function narrateDeployment(
  steps: readonly DeploymentStep[],
  logs: readonly RunLogLine[],
  opts: NarrateOptions = {}
): NarratedLine[] {
  const sorted = [...steps].sort((a, b) => a.seq - b.seq);
  const byId = new Map(sorted.map((s) => [s.id, s]));
  const times = [
    ms(opts.startedAt),
    ...sorted.map((s) => ms(s.startedAt)),
    ...logs.map((l) => ms(l.ts)),
  ].filter((n): n is number => n !== undefined);
  const origin = ms(opts.startedAt) ?? (times.length ? Math.min(...times) : 0);
  const drafts: Draft[] = [];
  let order = 0;
  const push = (line: Omit<NarratedLine, "offsetMs" | "ts">, at: number, rank: number) => {
    drafts.push({ ...line, ts: new Date(at).toISOString(), offsetMs: Math.max(0, at - origin), at, rank, order: order++ });
  };

  if (opts.revisionNumber !== undefined && (sorted.some((s) => s.startedAt) || logs.length > 0)) {
    push({ key: "received", phase: "build", text: `Received revision ${opts.revisionNumber}`, stream: "step" }, origin, RANK.start);
  }

  for (const s of sorted) {
    const start = ms(s.startedAt);
    if (start === undefined) continue;
    const phase = GROUP[s.phase];
    push({ key: `${s.id}:start`, phase, text: s.title, stream: "step" }, start, RANK.step);
    const end = ms(s.endedAt);
    if (end === undefined) continue;
    if (s.status === "done") push({ key: `${s.id}:done`, phase, text: `${s.title} · done`, stream: "step" }, end, RANK.finish);
    if (s.status === "failed") push({ key: `${s.id}:failed`, phase, text: `${s.title} · failed`, stream: "step", tone: "err" }, end, RANK.finish);
  }

  // A group's "ready" line: once every step in it is done.
  for (const key of ["build", "deploy", "verify"] as const) {
    const group = sorted.filter((s) => GROUP[s.phase] === key);
    if (group.length === 0 || !group.every((s) => s.status === "done")) continue;
    const ends = group.map((s) => ms(s.endedAt)).filter((n): n is number => n !== undefined);
    if (ends.length !== group.length) continue;
    const text = key === "build" && opts.rollback ? "Revision ready" : GROUP_DONE[key];
    push({ key: `group:${key}`, phase: key, text, stream: "step", tone: "ok" }, Math.max(...ends), RANK.group);
  }

  for (const l of logs) {
    if (l.stream === "provider" && !opts.raw) continue;
    const at = ms(l.ts);
    if (at === undefined) continue;
    const step = byId.get(l.stepId);
    push(
      { key: `log:${l.seq}`, ...(step ? { phase: GROUP[step.phase] } : {}), text: l.line, stream: l.stream },
      at,
      RANK.log
    );
  }

  drafts.sort((a, b) => a.at - b.at || a.rank - b.rank || a.order - b.order);
  return drafts.map(({ at: _at, rank: _rank, order: _order, ...line }) => line);
}

/** How many raw provider lines the toggle would add — "Raw (12)". */
export function rawLineCount(logs: readonly RunLogLine[]): number {
  return logs.filter((l) => l.stream === "provider").length;
}
