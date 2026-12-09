"use client";
/**
 * Health for one environment, plus the two day-two operations that belong on
 * a running service: restart it, or change its size in the working copy.
 * Both go through the same plan-first dialog as everything else.
 */
import { useState } from "react";
import { Activity, RotateCw, Scaling } from "lucide-react";
import { useJson } from "@/lib/client/api";
import { ServiceSize, type AnyManifest, type Revision, type Service } from "@/lib/domain/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusDot } from "@/components/ui/status-dot";
import { Sparkline } from "@/components/ui/sparkline";
import { Chip } from "@/components/ui/chip";
import { ActionConfirm, ErrorNote, SimulatedChip } from "@/components/screens/shared";
import { LatencyChart } from "./latency-chart";
import { ReplicaTileRow } from "./replica-tiles";
import { toPoints, type ChartSeriesInput, type LatencySample } from "./latency-series";

/** Health polls at this base rate; `useJson` slows down while nothing changes. */
const HEALTH_MS = 5000;

export interface HealthEvent {
  at: string;
  status: "ok" | "degraded" | "absent";
  reason: string;
  revisionNumber: number;
}

export interface ServiceHealth {
  status: "ok" | "degraded";
  replicasReady: number;
  replicasDesired: number;
  latencyMs: number;
  /** last ~30 minutes, oldest first; absent on older servers, empty when nothing has been sampled */
  latencySamples?: LatencySample[];
  reason: string;
  /** transitions in the last hour, oldest first (absent on older servers) */
  history?: HealthEvent[];
}

export interface HealthResponse {
  environmentId: string;
  simulated: boolean;
  services: Record<string, ServiceHealth>;
}

const localTime = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
};

const HISTORY_WORD: Record<HealthEvent["status"], string> = {
  ok: "healthy",
  degraded: "degraded",
  absent: "not deployed",
};

/** One line of "what this service has done in the last hour". */
function historyLine(history: HealthEvent[]): string {
  if (history.length === 0) return "No recorded change in the last hour.";
  if (history.length === 1)
    return `${HISTORY_WORD[history[0].status]} since ${localTime(history[0].at)} (r${history[0].revisionNumber}).`;
  return `Last hour: ${history.map((e) => `${HISTORY_WORD[e.status]} ${localTime(e.at)}`).join(" → ")}`;
}

export interface HealthStripProps {
  environmentId: string;
  environmentName: string;
  projectId: string | undefined;
  working: AnyManifest;
  running: Revision | undefined;
  deployed: boolean;
}

export function HealthStrip({
  environmentId,
  environmentName,
  projectId,
  working,
  running,
  deployed,
}: HealthStripProps) {
  const health = useJson<HealthResponse>(
    deployed ? `/api/health/${environmentId}` : null,
    HEALTH_MS
  );
  /** Restart and Scale are mutations, so they plan before they apply. */
  const [op, setOp] = useState<{ kind: "restart" | "scale"; service: Service } | null>(null);

  if (!deployed)
    return (
      <Card title="Service health">
        <EmptyState
          icon={<Activity className="h-5 w-5" />}
          title={`${environmentName} has never been deployed`}
          body="Health becomes available after a supported deployment. Review and deploy from the System map to start."
        />
      </Card>
    );

  if (health.error) return <Card title="Service health" actions={<Chip tone="warn">{health.data ? "Last reading unavailable" : "Unavailable"}</Chip>}><ErrorNote error={health.error} />{health.error.status !== 501 && <Button size="sm" variant="quiet" className="mt-3" onClick={health.refresh}>Retry health check</Button>}</Card>;

  const entries = Object.entries(health.data?.services ?? {});
  /** Names come from the revision that is running — the working copy may have renamed it. */
  const runningService = (id: string) => running?.manifest.services.find((s) => s.id === id);

  const seriesFor = (ids: string[]): ChartSeriesInput[] =>
    ids.map((id) => ({
      id,
      name: runningService(id)?.name ?? working.services.find((s) => s.id === id)?.name ?? id,
      points: toPoints(health.data?.services[id]?.latencySamples, chartNow),
    }));
  /** The window ends at the newest sample the server returned, so the axis and the data agree. */
  const chartNow = entries.reduce((latest, [, h]) => {
    const last = h.latencySamples?.[h.latencySamples.length - 1];
    const t = last ? Date.parse(last.at) : NaN;
    return Number.isFinite(t) ? Math.max(latest, t) : latest;
  }, 0);
  const allReady = entries.every(([, h]) => h.replicasReady >= h.replicasDesired);
  const totalReady = entries.reduce((n, [, h]) => n + h.replicasReady, 0);
  const totalDesired = entries.reduce((n, [, h]) => n + h.replicasDesired, 0);

  return (
    <div className="space-y-4">
      <Card
        title="Service health"
        subtitle={`${environmentName}${running ? ` · deployed r${running.number}` : ""} · refreshes automatically while visible`}
        actions={health.data?.simulated ? <SimulatedChip /> : undefined}
        padded={false}
        bodyClassName="p-3 sm:p-4"
      >
        {!health.data ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Skeleton height={132} />
            <Skeleton height={132} />
          </div>
        ) : entries.length === 0 ? (
          <p className="px-2 py-1 text-[13px] text-ink-mute">
            The live revision has no managed services to report on.
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {entries.map(([serviceId, h]) => {
              const live = runningService(serviceId);
              const editable = working.services.find((s) => s.id === serviceId);
              const name = live?.name ?? editable?.name ?? serviceId;
              const renamed = editable && live && editable.name !== live.name;
              const points = toPoints(h.latencySamples, chartNow).map((p) => p.ms);
              return (
                <div key={serviceId} className="min-w-0 rounded-card border border-line bg-bg1 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <StatusDot status={h.status === "ok" ? "ok" : "warn"} label={h.status === "ok" ? "Healthy" : "Degraded"} />
                      <span className="break-all font-mono text-[14px] font-medium text-ink">{name}</span>
                      <Chip tone={h.status === "ok" ? "ok" : "warn"}>{h.status === "ok" ? "healthy" : "degraded"}</Chip>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<Scaling className="h-3.5 w-3.5" />}
                        disabled={!editable}
                        disabledReason={`${name} is running here but is not in the working copy, so there is nothing to scale.`}
                        title={`Change ${name}'s size or replica count in the working copy`}
                        onClick={() => editable && setOp({ kind: "scale", service: editable })}
                      >
                        Scale
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<RotateCw className="h-3.5 w-3.5" />}
                        title={`Preview and restart ${name} in ${environmentName}`}
                        onClick={() =>
                          setOp({ kind: "restart", service: live ?? editable ?? ({ id: serviceId, name } as Service) })
                        }
                      >
                        Restart
                      </Button>
                    </span>
                  </div>
                  <div className="mt-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
                    <dl className="tnum flex gap-x-8">
                      <div>
                        <dt className="text-[11px] uppercase tracking-wide text-ink-mute">Replicas</dt>
                        <dd className="mt-1 font-mono text-[22px] leading-none text-ink">{h.replicasReady}<span className="text-ink-faint">/{h.replicasDesired}</span> <span className="text-[12px] text-ink-mute">ready</span></dd>
                      </div>
                      <div>
                        <dt className="text-[11px] uppercase tracking-wide text-ink-mute">Latency</dt>
                        <dd className="mt-1 font-mono text-[22px] leading-none text-ink">{h.latencyMs}<span className="text-[12px] text-ink-mute"> ms</span></dd>
                      </div>
                    </dl>
                    {points.length > 1 ? (
                      <Sparkline
                        points={points}
                        width={150}
                        height={34}
                        className={h.status === "ok" ? "text-ok" : "text-warn"}
                        label={`${name} latency, last ${points.length} samples, ${Math.min(...points)} to ${Math.max(...points)} ms`}
                      />
                    ) : (
                      <span className="text-[12px] text-ink-faint">No latency history yet</span>
                    )}
                  </div>
                  <p className="mt-3 text-[12px] text-ink-mute">{h.status === "ok" ? "Healthy" : "Degraded"} · {h.reason}</p>
                  {h.history && <p className="mt-1 text-[12px] leading-relaxed text-ink-faint" title={h.history.map((e) => `${e.at} — ${e.reason}`).join("\n")}>{historyLine(h.history)}</p>}
                  {renamed && <p className="mt-1 break-words text-[12px] text-warn">Named {editable.name} in the working copy. Deploy to update this environment.</p>}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {health.data && entries.length > 0 && (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <Card title="Latency over time" subtitle="Per service, last 30 minutes, ms" padded bodyClassName="p-4 sm:p-5">
            <LatencyChart series={seriesFor(entries.map(([id]) => id))} now={chartNow} />
          </Card>
          <Card
            title="Replica health"
            subtitle="Ready of desired, from the latest reading"
            footer={<span className="tnum">{allReady ? "All replicas ready" : "Not all replicas ready"} · {totalReady} of {totalDesired}</span>}
          >
            <div className="space-y-2">
              {entries.map(([id, h]) => (
                <ReplicaTileRow key={id} name={runningService(id)?.name ?? working.services.find((s) => s.id === id)?.name ?? id} ready={h.replicasReady} desired={h.replicasDesired} />
              ))}
            </div>
          </Card>
        </div>
      )}

      {op?.kind === "restart" && (
        <ActionConfirm
          open
          onClose={() => setOp(null)}
          actionId="ops.restartService"
          input={{ serviceId: op.service.id }}
          scope={{ projectId, environmentId }}
          title={`Restart ${op.service.name} in ${environmentName}`}
          description="A sandbox restart is recorded — it shows up in Activity and in this environment's history — but the generated logs and health here are computed from the deployed revision, so they will read exactly the same afterwards."
          confirmLabel="Restart"
          onDone={() => {
            setOp(null);
            health.refresh();
          }}
        />
      )}

      {op?.kind === "scale" && (
        <ScaleDialog
          service={op.service}
          running={running?.manifest.services.find((s) => s.id === op.service.id)}
          environmentName={environmentName}
          projectId={projectId}
          environmentId={environmentId}
          onClose={() => setOp(null)}
        />
      )}
    </div>
  );
}

/**
 * Scale through the same plan-first path as everything else. The controls sit
 * inside the confirmation, so the plan (and its cost) re-reads every time the
 * numbers change — you never confirm a plan for different numbers than the
 * ones on screen.
 */
function ScaleDialog({
  service,
  running,
  environmentName,
  projectId,
  environmentId,
  onClose,
}: {
  service: Service;
  running: Service | undefined;
  environmentName: string;
  projectId: string | undefined;
  environmentId: string;
  onClose: () => void;
}) {
  const [replicas, setReplicas] = useState(service.replicas);
  const [size, setSize] = useState(service.size);
  const unchanged = replicas === service.replicas && size === service.size;

  return (
    <ActionConfirm
      open
      onClose={onClose}
      actionId="ops.scaleService"
      input={{ projectId, serviceId: service.id, replicas, size }}
      scope={{ projectId, environmentId }}
      title={`Scale ${service.name}`}
      description={`This edits the working copy. ${environmentName} keeps running ${running ? `${running.replicas}× ${running.size}` : "what it has"} until you deploy the change.`}
      confirmLabel="Apply to working copy"
      onDone={onClose}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Replicas">
          <Select
            value={String(replicas)}
            onChange={(e) => setReplicas(Number(e.target.value))}
            options={Array.from({ length: 11 }, (_, n) => ({
              value: String(n),
              label: n === 0 ? "0 — stopped" : String(n),
            }))}
          />
        </Field>
        <Field label="Size">
          <Select
            value={size}
            onChange={(e) => setSize(e.target.value as Service["size"])}
            options={ServiceSize.options.map((s) => ({ value: s, label: s }))}
          />
        </Field>
      </div>
      <p className="mt-2 text-[12px] text-ink-faint">
        {unchanged
          ? `Currently ${service.replicas}× ${service.size} in the working copy — change something for this to do anything.`
          : `From ${service.replicas}× ${service.size} to ${replicas}× ${size} in the working copy.`}
      </p>
    </ActionConfirm>
  );
}
