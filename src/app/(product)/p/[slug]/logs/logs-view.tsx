"use client";
/**
 * 09 Logs — every running service's simulated log, merged by time, filtered by
 * revision, service and severity; a row opens the entry beside the table.
 *
 * Rows are real simulator output (`/api/logs/:envId/:serviceId`, one feed per
 * running service, see `useLogFeeds`). The `logs.entry` stub only supplies the
 * example explanation in the entry detail, and the detail of an example entry
 * id that is not in this environment's feed (Overview links to `?entry=log-3`).
 */
import Link from "next/link";
import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, ChevronRight, History, Layers, RotateCw } from "lucide-react";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { ErrorNote } from "@/components/screens/shared";
import { useProjectHref } from "@/components/shell/use-project-href";
import { useProjectData } from "@/components/shell/project-context";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Chip } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { cx } from "@/lib/format";
import { useLogFeeds, type FeedState } from "@/lib/client/project-views-logs";
import { useRunningSystem } from "@/lib/client/project-views-running";
import { serviceKindOf } from "@/lib/view/service-kind";
import {
  ALL_SERVICES,
  LOG_BUFFER_CAP,
  deploymentForRevision,
  emptyFilterMessage,
  filterLines,
  levelLabel,
  parseLogsUrl,
  resolveEntry,
  serialiseLogsUrl,
  utcTime,
  type LevelFilter,
  type LiveLogLine,
  type LogsUrlState,
} from "@/lib/view/project-views-logs";
import { LogEntryDrawer } from "./log-entry-drawer";
import { LEVEL_INK, ServiceLabel, type LogService } from "./log-parts";

export function LogsView() {
  const sys = useRunningSystem();
  const { deployments } = useProjectData();
  const href = useProjectHref();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const url = parseLogsUrl(params);

  const setUrl = useCallback(
    (patch: Partial<LogsUrlState>) => {
      const next = { ...parseLogsUrl(params), ...patch };
      router.replace(`${pathname}${serialiseLogsUrl(next, params.toString())}`, { scroll: false });
    },
    [params, pathname, router]
  );

  const env = sys.env;
  const envName = env?.name ?? "this environment";
  const liveRevision = sys.data.revisions.find((r) => r.id === env?.deployedRevisionId);
  const revisions = useMemo(() => [...sys.data.revisions].sort((a, b) => b.number - a.number), [sys.data.revisions]);
  const selectedNumber = url.revision ?? liveRevision?.number;
  const selectedRevision = revisions.find((r) => r.number === selectedNumber);
  const onLive = !url.revision || url.revision === liveRevision?.number;

  const services: LogService[] = useMemo(() => {
    const manifest = sys.running?.manifest;
    return sys.nodes
      .filter((n) => n.nodeType === "service")
      .map((n) => ({
        id: n.id,
        name: n.name,
        mark: manifest ? serviceKindOf(manifest, n.id).mark : "unknown",
        isStatic: n.kind === "static",
      }));
  }, [sys.nodes, sys.running]);
  const byId = useMemo(() => new Map(services.map((s) => [s.id, s])), [services]);
  const serviceIds = useMemo(() => services.filter((s) => !s.isStatic).map((s) => s.id), [services]);

  const feed = useLogFeeds(sys.deployed && sys.running ? env?.id : undefined, serviceIds);

  const service = url.service && byId.has(url.service) ? url.service : ALL_SERVICES;
  const chosen = service ? byId.get(service) : undefined;
  const visible = useMemo(() => filterLines(feed.lines, { service, level: url.level, since: url.since }), [feed.lines, service, url.level, url.since]);

  const liveDeployment =
    deploymentForRevision(deployments, env?.id, env?.deployedRevisionId) ?? sys.latestDeployment;
  const selectedDeployment = deploymentForRevision(deployments, env?.id, selectedRevision?.id);
  const viewDeployment = onLive ? liveDeployment : selectedDeployment;

  const entry = resolveEntry(url.entry, feed.lines, feed.settled || serviceIds.length === 0);
  const failed = Object.entries(feed.feeds).filter((e): e is [string, Extract<FeedState, { state: "error" }>] => e[1].state === "error");

  const header = (
    <PageHeader
      title="Logs"
      meta={[
        url.since ? `From ${utcTime(url.since)} UTC` : "Recent activity",
        envName,
        sys.deployed ? (
          <SimulatedLogsChip key="sim" provider={feed.provider?.displayName ?? sys.provider.name} />
        ) : null,
      ]}
      actions={
        sys.deployed && revisions.length > 0 ? (
          <div className="relative w-[200px]">
            <History aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 z-10 h-4 w-4 -translate-y-1/2 text-ink-mute" />
            <Select
              aria-label="Revision"
              value={String(selectedNumber ?? "")}
              style={{ paddingLeft: 34 }}
              onChange={(e) => {
                const n = Number(e.target.value);
                setUrl({ revision: n === liveRevision?.number ? undefined : n, entry: undefined });
              }}
              options={revisions.map((r) => ({
                value: String(r.number),
                label: `Revision ${r.number}${r.id === liveRevision?.id ? " · Live" : ""}`,
              }))}
            />
          </div>
        ) : undefined
      }
    />
  );

  let body: React.ReactNode;
  if (!env || sys.runningLoading) {
    body = <TableSkeleton />;
  } else if (sys.runningError) {
    body = (
      <div className="space-y-3">
        <ErrorNote error={sys.runningError} />
        <Button icon={<RotateCw className="h-4 w-4" aria-hidden="true" />} onClick={sys.retryRunning}>
          Try again
        </Button>
      </div>
    );
  } else if (!sys.deployed) {
    body = (
      <EmptyState
        icon={<Layers className="h-5 w-5" aria-hidden="true" />}
        title={`Nothing is running in ${envName}`}
        body="Logs start once a revision is deployed to this environment."
        action={
          <Link href={href("deploys")} className="font-semibold text-signal-text underline-offset-4 hover:underline">
            Go to Deploys →
          </Link>
        }
      />
    );
  } else {
    body = (
      <>
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <Select
            aria-label="Service"
            className="w-[192px] max-sm:min-w-0 max-sm:flex-1"
            value={service}
            disabled={!onLive}
            onChange={(e) => setUrl({ service: e.target.value || undefined, entry: undefined })}
            options={[
              { value: ALL_SERVICES, label: "All services" },
              ...services.map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
          <SegmentedControl<LevelFilter>
            label="Severity"
            className="max-sm:flex-1"
            block={false}
            value={url.level}
            onChange={(level) => setUrl({ level: level === "warn" ? "warn" : "all", entry: undefined })}
            options={[
              {
                value: "all",
                label: (
                  <>
                    <span className="sm:hidden">All</span>
                    <span className="max-sm:hidden">All events</span>
                  </>
                ),
              },
              { value: "warn", label: "Warnings" },
            ]}
          />
          {viewDeployment && (
            <Link
              href={href(`deploys/${viewDeployment.id}`)}
              className="ml-auto inline-flex items-center gap-2 text-[14px] font-medium text-ink hover:underline max-sm:hidden"
            >
              View deployment <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          )}
        </div>

        {!onLive ? (
          <EmptyState
            icon={<History className="h-5 w-5" aria-hidden="true" />}
            title={`No logs for Revision ${url.revision}`}
            body={`Logs are kept only for the live revision, Revision ${liveRevision?.number ?? "?"}.`}
            action={
              <Button onClick={() => setUrl({ revision: undefined })}>
                Show Revision {liveRevision?.number ?? ""} logs
              </Button>
            }
            secondaryAction={
              selectedDeployment ? (
                <Link
                  href={href(`deploys/${selectedDeployment.id}`)}
                  className="px-2 font-semibold text-signal-text underline-offset-4 hover:underline"
                >
                  View Revision {url.revision} deployment →
                </Link>
              ) : undefined
            }
          />
        ) : services.length === 0 ? (
          <EmptyState
            icon={<Layers className="h-5 w-5" aria-hidden="true" />}
            title={`Revision ${liveRevision?.number ?? ""} runs no services`}
            body="Databases and caches do not write logs here. Add a service and deploy it to see its output."
            action={
              <Link href={href("")} className="font-semibold text-signal-text underline-offset-4 hover:underline">
                Open the canvas →
              </Link>
            }
          />
        ) : (
          <>
            {url.since && <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px] text-ink-mute"><span>Showing events since <time dateTime={url.since}>{url.since.slice(0, 10)} {utcTime(url.since)} UTC</time>.</span><Button variant="link" size="sm" onClick={() => setUrl({ since: undefined })}>Clear time filter</Button></div>}
            {failed.length > 0 && (
              <div className="mb-4 space-y-2">
                {failed.map(([id, f]) => (
                  <Callout key={id} tone="err">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-ink">
                        <span className="font-semibold">{byId.get(id)?.name ?? id}:</span> {f.message}
                      </p>
                      <Button size="sm" icon={<RotateCw className="h-3.5 w-3.5" aria-hidden="true" />} onClick={() => feed.retry(id)}>
                        Retry
                      </Button>
                    </div>
                  </Callout>
                ))}
              </div>
            )}
            {chosen?.isStatic ? (
              <EmptyState
                title={`${chosen.name} writes no logs`}
                body="Static sites serve files directly, so there is nothing to log. Pick another service."
                action={<Button onClick={() => setUrl({ service: undefined })}>Show all services</Button>}
              />
            ) : visible.length === 0 && !feed.settled ? (
              <TableSkeleton label="Connecting to the log streams" />
            ) : visible.length === 0 ? (
              <EmptyState
                {...(url.since ? { title: "No matching events in this time window", body: "The loaded log buffer contains no matching events since the selected time." } : emptyFilterMessage({ level: url.level, serviceName: chosen?.name }))}
                action={
                  url.level === "warn" ? (
                    <Button onClick={() => setUrl({ level: "all" })}>Show all events</Button>
                  ) : undefined
                }
              />
            ) : (
              <LogTable
                lines={visible}
                services={byId}
                selected={entry.kind === "live" ? entry.line.id : undefined}
                onOpen={(id) => setUrl({ entry: id })}
              />
            )}
            {feed.dropped > 0 && (
              <p className="mt-3 text-[13px] text-ink-mute">
                Showing the newest {LOG_BUFFER_CAP} lines. {feed.dropped.toLocaleString("en-US")} older{" "}
                {feed.dropped === 1 ? "line was" : "lines were"} dropped from this page.
              </p>
            )}
            {viewDeployment && (
              <Link
                href={href(`deploys/${viewDeployment.id}`)}
                className="mt-4 inline-flex items-center gap-2 text-[14px] font-medium text-ink hover:underline sm:hidden"
              >
                View deployment <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            )}
          </>
        )}
      </>
    );
  }

  return (
    <PageLayout width="view">
      {header}
      {body}
      <LogEntryDrawer
        entry={entry}
        lines={feed.lines}
        services={byId}
        envId={env?.id ?? ""}
        nodeRefs={sys.nodeRefs}
        revisionNumber={liveRevision?.number}
        deploymentId={liveDeployment?.id}
        deploymentHref={liveDeployment ? href(`deploys/${liveDeployment.id}`) : undefined}
        now={sys.now}
        onOpen={(id) => setUrl({ entry: id })}
        onClose={() => setUrl({ entry: undefined })}
      />
    </PageLayout>
  );
}

function SimulatedLogsChip({ provider }: { provider: string }) {
  const label = `Generated by Zenith's log simulator. ${provider} does not send logs to Zenith; these lines were not written by a running process.`;
  return (
    <Tooltip label={label}>
      <span tabIndex={0} data-provenance="simulated" className="inline-flex rounded-full">
        <Chip tone="info">Simulated logs</Chip>
      </span>
    </Tooltip>
  );
}

function TableSkeleton({ label = "Loading logs" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-2">
      <Skeleton height={40} />
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} height={34} />
      ))}
    </div>
  );
}

function LogTable({
  lines,
  services,
  selected,
  onOpen,
}: {
  lines: LiveLogLine[];
  services: Map<string, LogService>;
  selected: string | undefined;
  onOpen: (id: string) => void;
}) {
  return (
    <div className="w-full overflow-x-auto">
      <table className="w-full table-fixed border-collapse text-left">
        <caption className="sr-only">Log lines, oldest first</caption>
        <colgroup>
          <col className="w-[112px] sm:w-[176px]" />
          <col className="max-sm:hidden sm:w-[146px]" />
          <col className="sm:w-[214px]" />
          <col className="max-sm:hidden" />
          <col className="w-10" />
        </colgroup>
        <thead>
          <tr className="bg-inset text-[13px] text-ink-mute">
            <th scope="col" className="rounded-l-ctl py-2.5 pr-3 pl-3 font-normal sm:pl-[18px]">
              Time · UTC
            </th>
            <th scope="col" className="py-2.5 pr-3 font-normal max-sm:hidden">
              Level
            </th>
            <th scope="col" className="py-2.5 pr-3 font-normal">
              <span className="max-sm:hidden">Service</span>
              <span className="sm:hidden">Service and event</span>
            </th>
            <th scope="col" className="py-2.5 pr-3 font-normal max-sm:hidden">
              Message
            </th>
            <th scope="col" className="rounded-r-ctl py-2.5">
              <span className="sr-only">Open</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const svc = services.get(l.serviceId);
            const time = utcTime(l.ts);
            return (
              <tr
                key={l.id}
                data-level={l.level}
                data-selected={selected === l.id || undefined}
                onClick={() => onOpen(l.id)}
                className={cx(
                  "cursor-pointer border-b border-line align-middle transition-colors",
                  selected === l.id
                    ? "bg-signal-dim"
                    : l.level === "warn"
                      ? "bg-warn-dim"
                      : l.level === "error"
                        ? "bg-err-dim"
                        : "hover:bg-inset"
                )}
              >
                <td className="py-3 pr-3 pl-3 align-top sm:py-0 sm:pl-[18px] sm:align-middle sm:h-[46px]">
                  <span className="block font-mono text-[13px] text-ink-mute">{time}</span>
                  <span className={cx("mt-1.5 block font-mono text-[12px] font-medium sm:hidden", LEVEL_INK[l.level])}>
                    {levelLabel(l.level)}
                  </span>
                </td>
                <td className={cx("pr-3 font-mono text-[12px] font-medium max-sm:hidden", LEVEL_INK[l.level])}>
                  {levelLabel(l.level)}
                </td>
                <td className="py-3 pr-3 align-top sm:py-0 sm:align-middle">
                  <ServiceLabel service={svc} fallback={l.serviceId} />
                  <span className="mt-1 block text-[13px] break-words text-ink sm:hidden">{l.message}</span>
                </td>
                <td className="truncate pr-3 font-mono text-[13px] text-ink max-sm:hidden" title={l.message}>
                  {l.message}
                </td>
                <td className="pr-2 text-right">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpen(l.id);
                    }}
                    aria-label={`Open ${levelLabel(l.level).toLowerCase()} entry from ${svc?.name ?? l.serviceId} at ${time} UTC`}
                    className="inline-grid h-8 w-8 place-items-center rounded-ctl text-ink-mute hover:bg-inset hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
