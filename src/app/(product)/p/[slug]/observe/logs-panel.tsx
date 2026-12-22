"use client";
/**
 * Legacy Observe: scoped local Sandbox logs for one or more services.
 * Hosted users see a real unavailable state, not a fixture, retry loop, or zero graph.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useEnvironmentHealth } from "@/lib/client/environment-health";
import { useEventStream } from "@/lib/client/api";
import type { AnyManifest, Revision } from "@/lib/domain/types";
import { Callout } from "@/components/ui/callout";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { LogViewer, type LogLine } from "@/components/ui/log-viewer";
import { Select } from "@/components/ui/select";
import { Sparkline } from "@/components/ui/sparkline";
import { ErrorNote } from "@/components/screens/shared";
import { ALL_SERVICES, resolveLogSelection } from "./log-selection";

const LOG_EVENTS = ["log", "error", "unavailable"];
const logUrl = (env: string, service: string, revision: string) =>
  "/api/logs/" + encodeURIComponent(env) + "/" + encodeURIComponent(service) + "?rev=" + encodeURIComponent(revision);

interface WireLine {
  seq: number;
  ts: string;
  line: string;
  stream?: string;
  /** Every simulated frame carries its own attribution. */
  simulated?: boolean;
}

export interface LogsPanelProps {
  environmentId: string;
  working: AnyManifest;
  running: Revision | undefined;
  runningError?: unknown;
  deployed: boolean;
  revisionId?: string;
}

export function LogsPanel(props: LogsPanelProps) {
  // The server authorizes local simulation per deployment. A label such as
  // "Sandbox" in the browser is not enough to open one or fabricate empty rates.
  const health = useEnvironmentHealth(props.environmentId, props.revisionId);
  const notice = !props.deployed ? "No revision is deployed in this environment." :
    (props.runningError || health.error) ? "Could not read the deployment’s log source. Retry the deployment or telemetry read." :
    !health.data ? "Checking the log source for the deployed revision…" :
    health.data.state !== "simulated" ? "No application log source is available for this revision. No logs were read." :
    !props.running || props.running.id !== props.revisionId ? "Loading services for the deployed revision…" : undefined;
  if (notice || !props.running || !props.revisionId) return <div id="application-logs"><Card title="Application logs">
    <p className="text-sm text-ink-mute" aria-live="polite">{notice}</p>
    {health.error && <button className="mt-2 text-sm text-signal-text" onClick={() => health.refresh()}>Retry log source</button>}
  </Card></div>;
  return <SandboxLogStreams key={JSON.stringify([props.environmentId, props.revisionId])} working={props.working} environmentId={props.environmentId} running={props.running} revisionId={props.revisionId}/>;
}

function SandboxLogStreams({
  environmentId,
  working,
  running,
  revisionId,
}: Pick<LogsPanelProps, "environmentId" | "working"> & { running: Revision; revisionId: string }) {
  const liveServices = running.manifest.services;
  const undeployed = useMemo(
    () => working.services.filter((s) => !liveServices.some((d) => d.id === s.id)),
    [working, liveServices]
  );

  // Deep link from the inspector: /observe?service=<id>. Read once, the same
  // way the System Map reads ?select=, so this page needs no Suspense boundary.
  const [serviceId, setServiceId] = useState(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("service") ?? "";
  });
  useEffect(() => {
    // Default to something that is actually running, not services[0] of the
    // working copy — an undeployed service streams nothing, forever. A deep
    // link that names a real service (live or undeployed) is kept.
    setServiceId((current) =>
      resolveLogSelection(current, liveServices.map((s) => s.id), undeployed.map((s) => s.id))
    );
  }, [liveServices, undeployed]);

  const allMode = serviceId === ALL_SERVICES;
  const chosenIsUndeployed = undeployed.some((s) => s.id === serviceId);
  const serviceName = liveServices.find((s) => s.id === serviceId)?.name ?? "service";

  const [lines, setLines] = useState<LogLine[]>([]);
  const [streamError, setStreamError] = useState<string>();
  const [feedConnections, setFeedConnections] = useState<Record<string, boolean>>({});
  const onFeedConnection = useCallback((url: string, isConnected: boolean) => {
    setFeedConnections((previous) => previous[url] === isConnected ? previous : { ...previous, [url]: isConnected });
  }, []);
  const onFeedError = useCallback((message: string) => { setLines([]); setStreamError(message); }, []);

  useEffect(() => {
    setLines([]);
    setStreamError(undefined);
  }, [serviceId, environmentId]);

  const addLines = useCallback((incoming: LogLine[], simulated?: boolean) => {
    if (simulated !== true) return;
    setLines((prev) => [...prev, ...incoming]);
  }, []);

  const onEvent = useCallback(
    (type: string, raw: unknown) => {
      if (type === "error" || type === "unavailable") {
        const e = raw as { message?: string; fix?: string };
        setStreamError([e.message, e.fix].filter(Boolean).join(" "));
        if (type === "unavailable") setLines([]);
        return;
      }
      const l = raw as WireLine;
      // The generator says which handle a line came out of; keep that, so stderr
      // stays visibly stderr and the viewer's stream filter has something to do.
      addLines(
        [
          {
            seq: l.seq,
            ts: l.ts,
            line: l.line,
            stream: l.stream === "stderr" ? "stderr" : "stdout",
          },
        ],
        l.simulated
      );
    },
    [addLines]
  );

  const { connected } = useEventStream(
    serviceId && !allMode && !chosenIsUndeployed
      ? logUrl(environmentId, serviceId, revisionId)
      : null,
    LOG_EVENTS,
    onEvent
  );

  /** In all-services mode every service gets its own stream; see LogFeed. */
  const merged = useMemo(
    () => (allMode ? [...lines].sort((a, b) => (a.ts ?? "").localeCompare(b.ts ?? "")) : lines),
    [allMode, lines]
  );

  const perMinute = useMemo(() => ratePerMinute(merged), [merged]);
  const errors = merged.filter((l) => l.stream === "stderr").length;

  const options = [
    ...(liveServices.length > 1
      ? [{ value: ALL_SERVICES, label: `All ${liveServices.length} deployed services` }]
      : []),
    ...liveServices.map((s) => ({ value: s.id, label: `${s.name} (${s.kind})` })),
    ...undeployed.map((s) => ({
      value: s.id,
      label: `${s.name} (${s.kind}) — not deployed here`,
    })),
  ];

  return (
    <div id="application-logs" className="min-w-0 scroll-mt-6">
    <Card
      title="Application logs"
      subtitle={`Local Sandbox simulation of r${running.number}. These lines are not read from a running process.`}
      actions={
        <>
          <Chip tone="info" title="Synthetic application logs, not live provider output.">simulated</Chip>
          {!streamError && !allMode && !chosenIsUndeployed && (
            <Chip tone={connected ? "info" : "warn"}>
              {connected ? "streaming" : "reconnecting"}
            </Chip>
          )}
          {!streamError && allMode && <Chip tone={liveServices.every((s) => feedConnections[logUrl(environmentId, s.id, revisionId)]) ? "info" : "warn"}>{liveServices.filter((s) => feedConnections[logUrl(environmentId, s.id, revisionId)]).length}/{liveServices.length} streams connected</Chip>}
        </>
      }
    >
      {working.services.length === 0 && liveServices.length === 0 ? (
        <p className="text-[13px] text-ink-mute">This system has no services yet.</p>
      ) : liveServices.length === 0 ? (
        <p className="text-[13px] text-ink-mute">
          r{running.number} has no services in it, so nothing is running to log
          {undeployed.length > 0
            ? ` — the ${undeployed.length} service${undeployed.length === 1 ? "" : "s"} in the working copy start logging once you deploy.`
            : "."}
        </p>
      ) : (
        <div className="space-y-3">
          <Select
            value={serviceId}
            onChange={(e) => setServiceId(e.target.value)}
            aria-label="Service"
            options={options}
          />

          {allMode &&
            liveServices.map((s) => (
              <LogFeed
                key={s.id}
                url={logUrl(environmentId, s.id, revisionId)}
                name={s.name}
                onLines={addLines}
                onConnection={onFeedConnection}
                onError={onFeedError}
              />
            ))}

          {chosenIsUndeployed ? (
            <Callout tone="warn">
              {working.services.find((s) => s.id === serviceId)?.name} is in the working copy but
              not in r{running.number}, so nothing is running to log. Deploy this
              environment to see its output.
            </Callout>
          ) : (
            <>
              {streamError && <ErrorNote error={new Error(streamError)} />}
              {merged.length > 0 && !streamError && <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-line py-3">
                <Sparkline
                  points={perMinute.points}
                  label={`Lines per minute over the last ${perMinute.points.length} minutes of the sample`}
                />
                <span className="tnum text-[12.5px] text-ink">
                  {perMinute.current}/min
                  <span className="text-ink-faint"> in this sample</span>
                </span>
                <span className="tnum text-[12.5px] text-ink-faint">
                  {errors} on stderr of {merged.length}
                </span>
              </div>}
              <LogViewer
                lines={merged}
                height={380}
                label={allMode ? "all services, application logs" : `${serviceName} application logs`}
                downloadName={`${allMode ? "all-services" : serviceName}-logs.txt`}
                emptyMessage={streamError ? "No current log lines are available." : "Waiting for the first local Sandbox line."}
              />
              <details className="text-[12px] leading-relaxed text-ink-mute">
                <summary className="w-fit cursor-pointer py-1 text-ink underline decoration-line underline-offset-4">About this log sample</summary>
                <p className="mt-2">On connection, the sandbox replays up to 200 lines per service, then streams new lines. Older lines are not stored. Search, filters, and Download use only the {merged.length} lines loaded here.</p>
              </details>
            </>
          )}
        </div>
      )}
    </Card>
    </div>
  );
}

/**
 * One service's stream, rendered as nothing. All-services mode needs one
 * EventSource per service and hooks cannot be called in a loop — a component
 * per feed is the honest way to say "N streams".
 */
function LogFeed({
  url,
  name,
  onLines,
  onConnection,
  onError,
}: {
  url: string;
  name: string;
  onLines: (lines: LogLine[], simulated?: boolean) => void;
  onConnection: (url: string, connected: boolean) => void;
  onError: (message: string) => void;
}) {
  const onEvent = useCallback(
    (type: string, raw: unknown) => {
      if (type === "error" || type === "unavailable") {
        const error = raw as { message?: string; fix?: string };
        onError(`${name}: ${[error.message, error.fix].filter(Boolean).join(" ") || "Log stream unavailable. Check the provider connection and select the service again to retry."}`);
        return;
      }
      if (type !== "log") return;
      const l = raw as WireLine;
      onLines(
        [
          {
            // no seq: sequence numbers are per service and would collide here
            ts: l.ts,
            line: `[${name}] ${l.line}`,
            stream: l.stream === "stderr" ? "stderr" : "stdout",
          },
        ],
        l.simulated
      );
    },
    [name, onLines, onError]
  );
  const { connected } = useEventStream(url, LOG_EVENTS, onEvent);
  useEffect(() => { onConnection(url, connected); }, [url, connected, onConnection]);
  return null;
}

/** Lines per minute over the sample that is loaded, oldest bucket first. */
function ratePerMinute(lines: LogLine[]): { points: number[]; current: number } {
  const counts = new Map<number, number>();
  for (const l of lines) {
    const t = l.ts ? Date.parse(l.ts) : NaN;
    if (Number.isNaN(t)) continue;
    const minute = Math.floor(t / 60000);
    counts.set(minute, (counts.get(minute) ?? 0) + 1);
  }
  if (counts.size === 0) return { points: [], current: 0 };
  const minutes = [...counts.keys()].sort((a, b) => a - b);
  const points: number[] = [];
  for (let m = minutes[0]; m <= minutes[minutes.length - 1]; m++) points.push(counts.get(m) ?? 0);
  // The newest minute is still filling up, so the rate is the one before it.
  return { points, current: points.length > 1 ? points[points.length - 2] : points[0] };
}
