"use client";
/**
 * 09 Logs — the entry detail: a drawer beside the table on desktop, a
 * full-screen sheet on phones (the kit Drawer does both). Esc or ✕ closes it
 * and clears `?entry=`.
 *
 * A live line shows its own facts and the lines around it from the loaded
 * buffer. Zenith cannot explain a line yet, so the explanation is the
 * `logs.entry` stub's example, labelled as such. An example entry id that is
 * not in this environment's feed (Overview links to `?entry=log-3`) is shown
 * from the stub, labelled as example data throughout.
 */
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useStubRead } from "@/components/screens/use-stub";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { Callout } from "@/components/ui/callout";
import { Drawer } from "@/components/ui/drawer";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { Skeleton } from "@/components/ui/skeleton";
import { cx } from "@/lib/format";
import { logs, type LogEntry } from "@/lib/stubs/logs";
import type { NodeRef } from "@/lib/stubs/shared";
import {
  LOG_BUFFER_CAP,
  exampleEntryForLevel,
  levelLabel,
  surroundingLines,
  utcTime,
  type EntryResolution,
  type LiveLogLine,
  type LogLevel,
} from "@/lib/view/project-views-logs";
import { LEVEL_INK, ServiceLabel, type LogService } from "./log-parts";

export interface LogEntryDrawerProps {
  entry: EntryResolution;
  lines: LiveLogLine[];
  services: Map<string, LogService>;
  envId: string;
  nodeRefs: NodeRef[];
  revisionNumber: number | undefined;
  deploymentId: string | undefined;
  deploymentHref: string | undefined;
  now: string;
  onOpen: (id: string) => void;
  onClose: () => void;
}

const SECTION = "mt-6 mb-2 text-[13px] font-semibold text-ink";

export function LogEntryDrawer(props: LogEntryDrawerProps) {
  const { entry, onClose } = props;
  const open = entry.kind !== "none";
  const exampleId =
    entry.kind === "example" ? entry.id : entry.kind === "live" ? exampleEntryForLevel(entry.line.level) : "log-0";
  const example = useStubRead(logs.entry, props.envId, exampleId, {
    nodes: props.nodeRefs,
    revisionNumber: props.revisionNumber,
    deploymentId: props.deploymentId,
    now: props.now,
  });

  const isExample = entry.kind === "example";
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Log entry"
      description={
        entry.kind === "live"
          ? `${utcTime(entry.line.ts)} UTC · ${props.services.get(entry.line.serviceId)?.name ?? entry.line.serviceId}`
          : isExample
            ? "Example entry — not from this environment"
            : undefined
      }
      footer={
        props.deploymentHref ? (
          <Link
            href={props.deploymentHref}
            className="inline-flex items-center gap-2 text-[14px] font-semibold text-signal-text hover:underline"
          >
            View deployment <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        ) : undefined
      }
    >
      {entry.kind === "live" && (
        <LiveEntry {...props} line={entry.line} example={example.data?.entry} explanation={example.data?.explanation} />
      )}
      {entry.kind === "example" &&
        (example.loading || !example.data ? (
          <EntrySkeleton />
        ) : (
          <ExampleEntry
            entry={example.data.entry}
            explanation={example.data.explanation}
            surrounding={example.data.surrounding}
            services={props.services}
            nodeRefs={props.nodeRefs}
          />
        ))}
      {entry.kind === "pending" && <EntrySkeleton />}
      {entry.kind === "missing" && (
        <Callout tone="info">
          This line is no longer loaded. The page keeps the newest {LOG_BUFFER_CAP} lines across all services, and the
          simulator replays only recent ones when you reconnect.
        </Callout>
      )}
    </Drawer>
  );
}

function EntrySkeleton() {
  return (
    <div role="status" aria-label="Loading the entry" className="space-y-3">
      <Skeleton height={18} width="60%" />
      <Skeleton height={18} width="40%" />
      <Skeleton height={60} />
    </div>
  );
}

function Facts({
  ts,
  level,
  service,
  revisionNumber,
}: {
  ts: string;
  level: LogLevel;
  service: React.ReactNode;
  revisionNumber: number | undefined;
}) {
  return (
    <KeyValueList divided aria-label="Entry details">
      <KeyValueRow label="Time" value={`${ts.slice(0, 10)} ${utcTime(ts)} UTC`} mono />
      <KeyValueRow
        label="Level"
        value={<span className={cx("font-mono text-[13px] font-medium", LEVEL_INK[level])}>{levelLabel(level)}</span>}
      />
      <KeyValueRow label="Service" value={service} />
      <KeyValueRow label="Revision" value={revisionNumber ? `Revision ${revisionNumber}` : "Unknown"} />
    </KeyValueList>
  );
}

function Message({ text }: { text: string }) {
  return (
    <>
      <h3 className={SECTION}>Message</h3>
      <p className="rounded-ctl bg-inset px-3 py-2.5 font-mono text-[13px] break-words text-ink">{text}</p>
    </>
  );
}

function LiveEntry({
  line,
  lines,
  services,
  revisionNumber,
  onOpen,
  example,
  explanation,
}: LogEntryDrawerProps & { line: LiveLogLine; example: LogEntry | undefined; explanation: string | undefined }) {
  const around = surroundingLines(lines, line.id, 3);
  return (
    <div>
      <Facts
        ts={line.ts}
        level={line.level}
        service={<ServiceLabel service={services.get(line.serviceId)} fallback={line.serviceId} />}
        revisionNumber={revisionNumber}
      />
      <Message text={line.message} />

      <div className="mt-6 mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold text-ink">What this means</h3>
        <ExampleDataChip stubId="logs.entry" />
      </div>
      {explanation && example ? (
        <div className="text-[14px] leading-relaxed text-ink-mute">
          <p>Zenith does not explain individual lines yet. An explanation will read like this one, written for an example line:</p>
          <p className="mt-2 font-mono text-[13px] text-ink">{example.message}</p>
          <p className="mt-1 text-ink">{explanation}</p>
        </div>
      ) : (
        <Skeleton height={48} />
      )}

      <h3 className={SECTION}>Lines around it</h3>
      <ol className="divide-y divide-line rounded-ctl border border-line" aria-label="Lines around this entry">
        {[...around.before, line, ...around.after].map((l) => (
          <li key={l.id}>
            <button
              type="button"
              disabled={l.id === line.id}
              aria-current={l.id === line.id || undefined}
              onClick={() => onOpen(l.id)}
              className={cx(
                "grid w-full grid-cols-[64px_44px_minmax(0,1fr)] gap-x-2 px-3 py-2 text-left text-[12.5px]",
                l.id === line.id ? "bg-signal-dim" : "hover:bg-inset"
              )}
            >
              <span className="font-mono text-ink-mute">{utcTime(l.ts)}</span>
              <span className={cx("font-mono font-medium", LEVEL_INK[l.level])}>{levelLabel(l.level)}</span>
              <span className="min-w-0 truncate">
                <span className="font-medium text-ink">{services.get(l.serviceId)?.name ?? l.serviceId}</span>{" "}
                <span className="font-mono text-ink-mute">{l.message}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[12px] text-ink-faint">From the lines loaded on this page, all services.</p>
    </div>
  );
}

function ExampleEntry({
  entry,
  explanation,
  surrounding,
  services,
  nodeRefs,
}: {
  entry: LogEntry;
  explanation: string;
  surrounding: LogEntry[];
  services: Map<string, LogService>;
  nodeRefs: NodeRef[];
}) {
  const name = (id: string) => services.get(id)?.name ?? nodeRefs.find((n) => n.id === id)?.name ?? id;
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-start gap-3">
        <ExampleDataChip stubId="logs.entry" />
        <p className="min-w-0 flex-1 text-[13px] leading-relaxed text-ink-mute">
          This entry is example data. It is not in this environment&apos;s logs, which come from the log simulator.
        </p>
      </div>
      <Facts
        ts={entry.ts}
        level={entry.level}
        service={<ServiceLabel service={services.get(entry.serviceId)} fallback={name(entry.serviceId)} />}
        revisionNumber={entry.revisionNumber}
      />
      <Message text={entry.message} />
      {explanation && (
        <>
          <h3 className={SECTION}>What this means</h3>
          <p className="text-[14px] leading-relaxed text-ink">{explanation}</p>
        </>
      )}
      {surrounding.length > 0 && (
        <>
          <h3 className={SECTION}>Lines around it</h3>
          <ol className="divide-y divide-line rounded-ctl border border-line" aria-label="Example lines around this entry">
            {surrounding.map((l) => (
              <li key={l.id} className="grid grid-cols-[64px_44px_minmax(0,1fr)] gap-x-2 px-3 py-2 text-[12.5px]">
                <span className="font-mono text-ink-mute">{utcTime(l.ts)}</span>
                <span className={cx("font-mono font-medium", LEVEL_INK[l.level])}>{levelLabel(l.level)}</span>
                <span className="min-w-0 truncate">
                  <span className="font-medium text-ink">{name(l.serviceId)}</span>{" "}
                  <span className="font-mono text-ink-mute">{l.message}</span>
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
