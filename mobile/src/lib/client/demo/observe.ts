/**
 * Simulated observation: health, metrics, logs and cost for an environment.
 *
 * Everything is derived from what is deployed and is a pure function of
 * (environment, service, time bucket), so two reads agree, a refresh never
 * rewrites history, and "follow" on a log simply sees the next buckets. All of
 * it is labelled `simulated` — nothing was measured against a running process.
 * Costs come from the same estimate table the plan uses.
 */
import type { CostEstimate, Environment, EnvironmentHealth, HealthState, LogLine, MetricKind, MetricRange, MetricSeries, Project, Service, ServiceHealth } from "@/lib/types";

import { costLines, monthlyCostUsd, SIZE_SPECS } from "./pricing";
import { hex, jitter, pick, rngFor, unit } from "./prng";
import { db, deployedManifest, deploymentsOf, nowIso } from "./store";

/* --------------------------------- health --------------------------------- */

const WORST: Record<HealthState, number> = { not_deployed: 0, healthy: 1, unknown: 2, degraded: 3, down: 4 };

export function environmentHealth(env: Environment, project: Project): EnvironmentHealth {
  const manifest = deployedManifest(env);
  const checkedAt = nowIso();
  if (!manifest)
    return {
      environmentId: env.id,
      state: "not_deployed",
      checkedAt,
      simulated: true,
      services: project.workingManifest.services.map((s) => ({ serviceId: s.id, name: s.name, state: "not_deployed", readyReplicas: 0, desiredReplicas: s.replicas, note: "Nothing is deployed here yet." })),
    };

  const degraded = db().degraded[env.id] ?? {};
  const minute = Math.floor(Date.now() / 60_000);
  const services = manifest.services
    .filter((s) => s.ownership === "managed")
    .map((s): ServiceHealth => {
      const latencyMs = s.kind === "web" ? 14 + jitter(`probe:${env.id}:${s.id}`, 0, 40) + jitter(`probe:${env.id}:${s.id}:${minute}`, 0, 9) : undefined;
      if (s.replicas === 0) return { serviceId: s.id, name: s.name, state: "unknown", readyReplicas: 0, desiredReplicas: 0, note: "Scaled to zero replicas — nothing is running to check." };
      const trouble = degraded[s.id];
      if (trouble) return { serviceId: s.id, name: s.name, state: "degraded", readyReplicas: s.replicas, desiredReplicas: s.replicas, latencyMs, note: trouble.note };
      return { serviceId: s.id, name: s.name, state: "healthy", readyReplicas: s.replicas, desiredReplicas: s.replicas, latencyMs };
    });
  const state = services.reduce<HealthState>((worst, s) => (WORST[s.state] > WORST[worst] ? s.state : worst), services.length ? "healthy" : "unknown");
  return { environmentId: env.id, state, checkedAt, services, simulated: true };
}

/* --------------------------------- metrics -------------------------------- */

const RANGES: Record<MetricRange, { points: number; stepMs: number }> = {
  "1h": { points: 60, stepMs: 60_000 },
  "24h": { points: 96, stepMs: 15 * 60_000 },
  "7d": { points: 84, stepMs: 2 * 3_600_000 },
};

const KINDS: MetricKind[] = ["requests", "latency_p95", "error_rate", "cpu", "memory"];
const UNITS: Record<MetricKind, MetricSeries["unit"]> = { requests: "rpm", latency_p95: "ms", error_rate: "%", cpu: "%", memory: "MB" };
const LABELS: Record<MetricKind, string> = { requests: "Requests", latency_p95: "Latency p95", error_rate: "Error rate", cpu: "CPU", memory: "Memory" };
const WORKER_LABELS: Record<MetricKind, string> = { requests: "Jobs", latency_p95: "Job duration p95", error_rate: "Job retries", cpu: "CPU", memory: "Memory" };

/** How busy the system is at a moment, 0.2–1: a daily curve peaking mid-afternoon UTC, quieter at weekends. */
function load(t: number): number {
  const date = new Date(t);
  const hour = date.getUTCHours() + date.getUTCMinutes() / 60;
  const daily = 0.6 + 0.4 * Math.sin(((hour - 9) / 24) * 2 * Math.PI);
  const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6 ? 0.72 : 1;
  return Math.max(0.2, daily * weekend);
}

const TRAFFIC: Record<Environment["class"], number> = { production: 1, staging: 0.085, sandbox: 0.015 };

function sample(kind: MetricKind, env: Environment, s: Service, t: number, stepMs: number): number {
  const bucket = Math.floor(t / stepMs);
  // Two neighbouring noise samples blended, so a line wanders instead of jumping.
  const noise = (salt: string) => (unit(`${env.id}:${s.id}:${salt}:${stepMs}:${bucket}`) + unit(`${env.id}:${s.id}:${salt}:${stepMs}:${bucket - 1}`)) - 1;
  const busy = load(t);
  const worker = s.kind !== "web" && s.kind !== "static";
  const trouble = db().degraded[env.id]?.[s.id];
  const troubled = trouble && t >= Date.parse(trouble.since);

  switch (kind) {
    case "requests": {
      const base = (worker ? 42 : 460) * TRAFFIC[env.class];
      return Math.max(0, base * busy * (1 + 0.14 * noise("rq")) * (troubled ? 0.7 : 1));
    }
    case "latency_p95":
      return worker ? 1700 + 900 * busy + 260 * noise("lt") + (troubled ? 1400 : 0) : 96 + 110 * busy * busy + 22 * noise("lt") + (troubled ? 240 : 0);
    case "error_rate": {
      const spike = unit(`${env.id}:${s.id}:spike:${stepMs}:${bucket}`) < 0.035 ? 1.2 + 1.6 * unit(`${env.id}:${s.id}:spikeh:${bucket}`) : 0;
      return Math.max(0, (worker ? 0.9 : 0.28) + 0.22 * Math.abs(noise("er")) + spike + (troubled ? trouble.errorPct + 2.5 * noise("deg") : 0));
    }
    case "cpu":
      return Math.min(97, Math.max(2, 14 + 48 * busy * (env.class === "production" ? 1 : 0.45) + 6 * noise("cpu") + (troubled ? 16 : 0)));
    case "memory":
      return SIZE_SPECS[s.size].memoryMb * Math.min(0.94, 0.4 + 0.14 * busy + 0.03 * noise("mem") + (troubled ? 0.12 : 0));
  }
}

const tidy = (kind: MetricKind, v: number): number =>
  kind === "error_rate" ? Math.round(v * 100) / 100 : kind === "cpu" ? Math.round(v * 10) / 10 : kind === "requests" && v < 20 ? Math.round(v * 10) / 10 : Math.round(v);

function combine(kind: MetricKind, values: number[], services: Service[]): number {
  if (values.length === 0) return 0;
  if (kind === "requests") return values.reduce((a, b) => a + b, 0);
  if (kind === "latency_p95") return Math.max(...values);
  if (kind === "memory") return values.reduce((sum, v, i) => sum + v * Math.max(1, services[i]!.replicas), 0);
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Five series for a service, or for the whole environment when no service is named. Empty when nothing runs. */
export function environmentMetrics(env: Environment, range: MetricRange, serviceId?: string): MetricSeries[] {
  const manifest = deployedManifest(env);
  if (!manifest) return [];
  const managed = manifest.services.filter((s) => s.ownership === "managed" && s.replicas > 0);
  const only = serviceId ? managed.filter((s) => s.id === serviceId) : managed;
  if (only.length === 0) return [];
  const { points, stepMs } = RANGES[range];
  const end = Math.floor(Date.now() / stepMs) * stepMs;
  const web = only.filter((s) => s.kind === "web" || s.kind === "static");
  const workerOnly = web.length === 0;

  return KINDS.map((kind): MetricSeries => {
    // Requests and latency describe the front door when there is one; a worker's own view counts jobs.
    const subject = (kind === "requests" || kind === "latency_p95") && !workerOnly ? web : only;
    const valueAt = (t: number) => combine(kind, subject.map((s) => sample(kind, env, s, t, stepMs)), subject);
    const series: { t: string; v: number }[] = [];
    let total = 0;
    let previous = 0;
    for (let i = points - 1; i >= 0; i--) {
      const t = end - i * stepMs;
      const v = valueAt(t);
      total += v;
      previous += valueAt(t - points * stepMs);
      series.push({ t: new Date(t).toISOString(), v: tidy(kind, v) });
    }
    return {
      kind,
      label: (workerOnly ? WORKER_LABELS : LABELS)[kind],
      unit: UNITS[kind],
      serviceId,
      points: series,
      current: series[series.length - 1]!.v,
      deltaPct: previous > 0 ? Math.round(((total - previous) / previous) * 1000) / 10 : 0,
      simulated: true,
    };
  });
}

/* ----------------------------------- logs --------------------------------- */

const GENERIC_PATHS = ["/", "/health", "/api/orders", "/api/orders/8821", "/api/users/me", "/api/search?q=shoes", "/api/cart", "/api/checkout"] as const;
const METHODS = ["GET", "GET", "GET", "POST", "PUT"] as const;
const GENERIC_JOBS = ["reindex-catalog", "send-digest", "expire-carts", "sync-inventory", "rollup-metrics"] as const;

type Made = Pick<LogLine, "level" | "message">;

function webLine(rng: () => number, s: Service, key: string, troubled: boolean): Made {
  const rid = hex(key);
  const ip = `10.0.${1 + Math.floor(rng() * 3)}.${10 + Math.floor(rng() * 200)}`;
  const roll = rng();
  const slow = rng() < 0.06;
  const ms = slow ? 400 + Math.floor(rng() * 1800) : 4 + Math.floor(rng() * 90);
  if (roll < 0.035) return { level: "debug", message: `pool=postgres idle=${1 + Math.floor(rng() * 4)} active=${Math.floor(rng() * 3)} wait=0ms` };

  let method: string;
  let path: string;
  let ok = 200;
  if (s.name.includes("upload")) {
    const id = hex(`${key}:id`, 6);
    const route = pick(rng, ["POST /uploads", "POST /uploads", "GET /uploads/u_", "GET /jobs/j_", "GET /results/j_", "GET /healthz"] as const);
    [method, path] = route.split(" ") as [string, string];
    if (path.endsWith("_")) path += id;
    if (method === "POST") {
      ok = 201;
      if (rng() < 0.05) return { level: "warn", message: `req=${rid} POST /uploads 413 ${ms}ms ${ip} rejected="payload ${(25 + rng() * 14).toFixed(1)}MB over the 25MB limit"` };
    }
  } else {
    method = pick(rng, METHODS);
    path = pick(rng, GENERIC_PATHS);
    if (path === "/api/checkout" && rng() < 0.1) return { level: "warn", message: `req=${rid} POST /api/checkout 402 ${ms}ms ${ip} declined="card_declined"` };
  }
  if (rng() < (troubled ? 0.18 : 0.02)) return { level: "error", message: `req=${rid} ${method} ${path} ${rng() < 0.5 ? 502 : 500} ${ms + 2000}ms upstream_error="dependency timed out"` };
  return { level: slow && ms > 1200 ? "warn" : "info", message: `req=${rid} ${method} ${path} ${ok} ${ms}ms ${ip}${slow && ms > 1200 ? " slow=true" : ""}` };
}

function workerLine(rng: () => number, s: Service, key: string, troubled: boolean): Made {
  const roll = rng();
  if (roll < 0.05) return { level: "debug", message: `poll queue depth=${Math.floor(rng() * 6)} inflight=${Math.floor(rng() * Math.max(1, s.replicas) * 2)}` };
  const retry = rng() < (troubled ? 0.24 : 0.03);
  if (s.name.includes("process")) {
    const job = `j_${hex(`${key}:job`, 6)}`;
    if (retry && rng() < 0.12) return { level: "error", message: `job=process-upload id=${job} failed after 3 attempts error="lock contention" — moved to the dead-letter queue` };
    if (retry) return { level: "warn", message: `job=process-upload id=${job} attempt=2 retrying after error="lock contention"` };
    return { level: "info", message: `job=process-upload id=${job} file=u_${hex(`${key}:file`, 6)} size=${(0.4 + rng() * 9).toFixed(1)}MB done in ${900 + Math.floor(rng() * 21000)}ms` };
  }
  const job = pick(rng, GENERIC_JOBS);
  if (retry) return { level: "warn", message: `job=${job} attempt=2 retrying after error="lock contention"` };
  return { level: "info", message: `job=${job} processed=${1 + Math.floor(rng() * 240)} in ${40 + Math.floor(rng() * 3000)}ms` };
}

/**
 * The newest `limit` lines for a service, oldest first. One line per time
 * bucket, so each call a few seconds later ends with a few fresh lines.
 */
export function serviceLogs(env: Environment, serviceId: string, limit = 300): LogLine[] {
  const manifest = deployedManifest(env);
  const s = manifest?.services.find((x) => x.id === serviceId);
  if (!s || s.kind === "static" || s.replicas === 0) return [];

  const lastDeploy = deploymentsOf(env.id).find((d) => d.status === "succeeded");
  const since = Date.parse(lastDeploy?.endedAt ?? env.createdAt);
  const revision = db().revisions.find((r) => r.id === env.deployedRevisionId);
  const worker = s.kind !== "web";
  const interval = s.kind === "cron" ? 3_600_000 : worker ? (env.class === "production" ? 1800 : 2600) : env.class === "production" ? 700 : 1900;
  const trouble = db().degraded[env.id]?.[s.id];
  const count = Math.max(1, Math.min(limit, 1000));
  const current = Math.floor(Date.now() / interval);
  const out: LogLine[] = [];

  for (let bucket = current - count; bucket < current; bucket++) {
    const key = `${env.id}:${s.id}:${bucket}`;
    const ts = bucket * interval + jitter(`${key}:ts`, 0, Math.max(0, Math.min(interval, 60_000) - 1));
    if (ts < since) continue;
    const rng = rngFor(key);
    const troubled = !!trouble && ts >= Date.parse(trouble.since);
    const made: Made =
      s.kind === "cron"
        ? { level: "info", message: `run schedule="${s.schedule ?? "* * * * *"}" exit=0 duration=${200 + Math.floor(rng() * 8000)}ms` }
        : worker
          ? workerLine(rng, s, key, troubled)
          : webLine(rng, s, key, troubled);
    out.push({ ts: new Date(ts).toISOString(), serviceId: s.id, simulated: true, ...made });
  }

  // A release inside the window: the service's own start-up lines open the log.
  if (out.length < count) {
    const boot: Made[] = worker
      ? [{ level: "info", message: `worker started revision=r${revision?.number ?? "?"} replicas=${s.replicas}` }]
      : [
          { level: "info", message: `boot revision=r${revision?.number ?? "?"} replicas=${s.replicas} size=${s.size}` },
          { level: "info", message: `listening on :${s.port ?? 8080}${s.healthPath ? ` health=${s.healthPath}` : ""}` },
        ];
    out.unshift(...boot.map((made, i): LogLine => ({ ts: new Date(since + i * 40).toISOString(), serviceId: s.id, simulated: true, ...made })));
  }
  return out.slice(-count);
}

/* ----------------------------------- cost --------------------------------- */

/** Lines per node from the price table, the budget, and what the estimate was at each of the last six month ends. */
export function environmentCost(env: Environment): CostEstimate {
  const s = db();
  // An environment that runs nothing costs nothing; what it would cost is the plan's job to say.
  const manifest = deployedManifest(env);
  const succeeded = deploymentsOf(env.id).filter((d) => d.status === "succeeded" && d.endedAt);
  const today = new Date();
  const history: CostEstimate["history"] = [];
  for (let back = 5; back >= 0; back--) {
    const monthStart = Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 1);
    const monthEnd = back === 0 ? Date.now() : Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back + 1, 1);
    const running = succeeded.find((d) => Date.parse(d.endedAt!) <= monthEnd);
    const then = running ? s.revisions.find((r) => r.id === running.revisionId)?.manifest : undefined;
    history.push({ month: new Date(monthStart).toISOString().slice(0, 7), usd: then ? monthlyCostUsd(then) : 0 });
  }
  return {
    environmentId: env.id,
    monthlyUsd: manifest ? monthlyCostUsd(manifest) : 0,
    budgetUsdMonthly: env.policies.budgetUsdMonthly,
    lines: manifest ? costLines(manifest) : [],
    history,
  };
}
