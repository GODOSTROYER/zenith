import type { ProbeSnapshot } from "./latency";
import { matchesProbeRegistration, probeEndpointSha256, type ProbeConfig } from "./probe-registration";
import type { ComputeCatalogCoverage, ComputeProvider } from "./types";

interface Region { provider: ComputeProvider; region: string }
type ProbeState = "fresh" | "missing" | "unregistered" | "registration_mismatch" | "incomplete" | "stale" | "future";
interface ProbeRegionCoverage extends Region {
  state: ProbeState;
  reason: string;
  targetId?: string;
  observedAt?: string;
  sampleCount?: number;
  measuredP95Ms?: number;
  endpointSha256?: string;
}

/** Compare a completed observation with today's registered audience worker and endpoint. */
export function probeCoverage(config: ProbeConfig, serving: ProbeConfig | undefined, snapshot: ProbeSnapshot | undefined, coverage: readonly ComputeCatalogCoverage[],
  asOf: Date, maxAgeMinutes = 60) {
  if (!Number.isFinite(asOf.getTime()) || !Number.isFinite(maxAgeMinutes) || maxAgeMinutes <= 0 || maxAgeMinutes > 1440) {
    throw Error("Latency coverage needs a valid time and a freshness window of up to 1440 minutes.");
  }
  if (snapshot && (snapshot.workspaceId !== config.workspaceId || snapshot.environmentId !== config.environmentId || snapshot.audienceId !== config.audienceId)) {
    throw Error("Latency snapshot scope mismatch.");
  }
  const key = ({ provider, region }: Region) => provider + "/" + region;
  const targets = new Map(config.targets.map(target => [key(target), target]));
  const servingTargets = new Map(serving?.targets.map(target => [key(target), target]));
  const servingOrigin = serving && serving.workspaceId === config.workspaceId && serving.environmentId === config.environmentId &&
    serving.audienceId === config.audienceId && serving.vantageId === config.vantageId &&
    !!config.expectedHostname && serving.expectedHostname?.toLowerCase() === config.expectedHostname.toLowerCase();
  const observed = new Map(snapshot?.observations.map(row => [key(row), row]));
  const failed = new Map(snapshot?.failedWindows?.map(row => [key(row), row]));
  const regions = new Map<string, Region>();
  for (const provider of coverage) for (const region of provider.regions) {
    const location = { provider: provider.provider, region };
    regions.set(key(location), location);
  }
  for (const { provider, region } of [...config.targets, ...(serving?.targets ?? [])]) regions.set(key({ provider, region }), { provider, region });

  const rows: ProbeRegionCoverage[] = [...regions].sort(([a], [b]) => a.localeCompare(b)).map(([id, location]): ProbeRegionCoverage => {
    const target = targets.get(id);
    if (!target) return { ...location, state: "unregistered", reason: "No regional endpoint is registered for this audience." };
    const registered = { ...location, targetId: target.targetId };
    const active = servingTargets.get(id);
    if (!servingOrigin || !active || probeEndpointSha256(active) !== probeEndpointSha256(target)) {
      return { ...registered, state: "registration_mismatch", reason: "The serving registry lacks the intended audience worker or regional endpoint." };
    }
    const measurement = observed.get(id);
    const failure = failed.get(id);
    const window = measurement ?? failure;
    if (!window || !snapshot) return { ...registered, state: "missing", reason: "No sampling window was published for this scope and region." };
    const details = { ...registered, observedAt: window.observedAt, sampleCount: window.sampleCount, endpointSha256: window.endpointSha256 };
    if (!matchesProbeRegistration(config, target, snapshot, window)) {
      return { ...details, state: "registration_mismatch", reason: "The stored window does not establish the currently registered worker and endpoint." };
    }
    const ageMs = asOf.getTime() - Date.parse(window.observedAt);
    if (!(ageMs >= 0)) return { ...details, state: "future", reason: "The sampling window starts after the report time." };
    if (failure || !measurement || window.sampleCount < Math.max(config.samples, serving.samples)) {
      return { ...details, state: "incomplete", reason: failure ? "Probe failed: " + failure.reason + "." : "Too few samples for the registered window." };
    }
    if (ageMs > maxAgeMinutes * 60_000) return { ...details, state: "stale", reason: "The observation exceeds the maximum age." };
    return { ...details, state: "fresh", measuredP95Ms: measurement.valueMs, reason: "The complete authenticated sampling window is current." };
  });
  const fresh = rows.filter(row => row.state === "fresh").length;
  return { workspaceId: config.workspaceId, environmentId: config.environmentId, audienceId: config.audienceId,
    vantageId: config.vantageId, workerHostname: snapshot?.workerHostname ?? null, asOf: asOf.toISOString(), maxAgeMinutes,
    metric: "tcp_connect_p95_ms" as const, regions: rows, fresh, excluded: rows.length - fresh, complete: fresh === rows.length };
}
