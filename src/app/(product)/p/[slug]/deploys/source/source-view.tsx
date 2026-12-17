"use client";
/**
 * 45 Source activity (state 1): the project's repository, the automatic-deploy
 * switch, and recent pushes.
 *
 * Real: the repository binding (`GET /api/platform/v1/github/project-source`,
 * admin-only today — a 403 or no binding is said plainly). Stubs: automatic
 * deploys (`sources.autoDeploy` / `sources.setAutoDeploy` — nothing changes)
 * and pushes (`sources.pushes` — example data, labelled, because the GitHub
 * webhook accepts installation events only).
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { GitBranch, History } from "lucide-react";
import { ApiError, api } from "@/lib/client/api";
import { sources } from "@/lib/stubs/sources";
import {
  PUSH_FILTERS,
  emptyPushesText,
  filterPushes,
  parsePushFilter,
  shortSha,
  utcClock,
  type PushFilter,
} from "@/lib/view/deploys-source";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile } from "@/components/ui/icon-tile";
import { ListRow } from "@/components/ui/list-row";
import { SectionHeader } from "@/components/ui/section-header";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleRow } from "@/components/ui/toggle-row";
import { ServiceMark } from "@/components/marks";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { buildProjectHref } from "@/components/shell/use-project-href";
import { useSelectedEnv } from "@/components/screens/project-data";
import { useStubAction, useStubRead } from "@/components/screens/use-stub";
import { PUSHES_UNAVAILABLE, PushStatusPill, useStableNow } from "./source-shared";

interface ProjectSource {
  repository: string;
  ref: string;
}

type Binding =
  | { state: "loading" }
  | { state: "bound"; source: ProjectSource }
  | { state: "none" }
  | { state: "restricted" }
  | { state: "error"; message: string };

/** The project's repository binding, read the way the Repository page reads it. */
function useProjectSource(projectId: string, workspaceId: string): Binding {
  const [binding, setBinding] = useState<Binding>({ state: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    setBinding({ state: "loading" });
    const query = new URLSearchParams({ projectId });
    api<{ source: ProjectSource | null }>(`/api/platform/v1/github/project-source?${query}`, {
      credentials: "same-origin",
      headers: { "x-zenith-workspace": workspaceId },
      signal: controller.signal,
    })
      .then((out) => {
        if (controller.signal.aborted) return;
        setBinding(out.source ? { state: "bound", source: out.source } : { state: "none" });
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        if (e instanceof ApiError && (e.status === 403 || e.status === 401)) setBinding({ state: "restricted" });
        else setBinding({ state: "error", message: e instanceof Error ? e.message : "The repository could not be read." });
      });
    return () => controller.abort();
  }, [projectId, workspaceId]);
  return binding;
}

export function SourceView() {
  const { data, projectId, slug, env } = useSelectedEnv();
  const router = useRouter();
  const params = useSearchParams();
  const filter = parsePushFilter(params.get("filter"));
  const now = useStableNow();
  const binding = useProjectSource(projectId, data.project.workspaceId);
  const repository = binding.state === "bound" ? binding.source.repository : undefined;
  const branch = binding.state === "bound" ? binding.source.ref : undefined;

  const auto = useStubRead(sources.autoDeploy, projectId, { repository, branch });
  const setAuto = useStubAction(sources.setAutoDeploy);
  const pushes = useStubRead(sources.pushes, projectId, { status: "all" }, { now });
  const shown = pushes.data ? filterPushes(pushes.data.pushes, filter) : undefined;

  const setFilter = (next: PushFilter) => {
    const q = new URLSearchParams(params.toString());
    if (next === "all") q.delete("filter");
    else q.set("filter", next);
    const qs = q.toString();
    router.replace(qs ? `?${qs}` : "?", { scroll: false });
  };

  return (
    <PageLayout width="view">
      <PageHeader
        back={{ href: buildProjectHref(slug, "deploys", { env: env?.id }), label: "Deploys" }}
        title="Source activity"
        meta="Follow each push from GitHub to your deployment."
      />

      <section
        aria-label="Repository"
        className="grid grid-cols-1 gap-x-8 rounded-card border border-line bg-bg2 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] sm:items-center sm:px-6 sm:py-5"
      >
        <div className="flex min-w-0 items-center gap-4 pb-4 max-sm:border-b max-sm:border-line sm:pb-0">
          <IconTile size={46}>
            <ServiceMark kind="github" size={24} />
          </IconTile>
          <RepositoryLine binding={binding} setupHref={buildProjectHref(slug, "setup/github", { env: env?.id })} />
        </div>
        <ToggleRow
          className="max-sm:pt-4"
          title="Automatic deploys"
          description="For pushes to this branch"
          checked={auto.data?.enabled ?? false}
          stateLabel={auto.data?.enabled ? "On" : "Off"}
          onChange={(enabled) => void setAuto.run(projectId, { enabled, ...(branch ? { branch } : {}) })}
        />
      </section>

      <section aria-labelledby="recent-pushes" className="mt-10">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-line pb-3">
          <SectionHeader as="h2" id="recent-pushes" title="Recent pushes" icon={<History />} />
          <SegmentedControl
            label="Show pushes"
            appearance="tinted"
            options={PUSH_FILTERS}
            value={filter}
            onChange={setFilter}
            className="max-sm:w-full"
            block={false}
          />
        </div>
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-line py-3">
          <ExampleDataChip stubId="sources.pushes" label={sources.pushes.info.label} />
          <p className="min-w-0 flex-[1_1_20rem] text-[13.5px] leading-5 text-ink-mute">{PUSHES_UNAVAILABLE}</p>
        </div>

        {!shown ? (
          <div className="space-y-3 py-4" aria-busy="true">
            <Skeleton height={44} />
            <Skeleton height={44} />
            <Skeleton height={44} />
          </div>
        ) : shown.length === 0 ? (
          <EmptyState
            title={emptyPushesText(filter)}
            body="Pushes GitHub delivers to Zenith show here with what happened to each one."
            action={
              <Button variant="quiet" onClick={() => setFilter("all")}>
                Show all pushes
              </Button>
            }
          />
        ) : (
          <ul aria-label="Pushes">
            {shown.map((p) => (
              <ListRow
                key={p.deliveryId}
                as="li"
                href={buildProjectHref(slug, `deploys/source/${encodeURIComponent(p.deliveryId)}`, { env: env?.id })}
                leading={
                  <IconTile size={36}>
                    <GitBranch aria-hidden="true" />
                  </IconTile>
                }
                title={p.message}
                subtitle={
                  <>
                    <span className="font-mono text-[12.5px]">{shortSha(p.sha)}</span>
                    <span className="ml-2.5">{p.author}</span>
                  </>
                }
                columns={[
                  <span key="b" className="font-mono text-[13px] text-ink-mute">
                    {p.branch}
                  </span>,
                  <span key="t" className="text-ink-mute">
                    {utcClock(p.at)} UTC
                  </span>,
                ]}
                template="minmax(0,2.4fr) minmax(0,1fr) minmax(0,1fr) auto"
                trailing={
                  <span className="inline-flex justify-end sm:w-[92px]">
                    <PushStatusPill status={p.status} />
                  </span>
                }
              />
            ))}
          </ul>
        )}
      </section>
    </PageLayout>
  );
}

function RepositoryLine({ binding, setupHref }: { binding: Binding; setupHref: string }) {
  if (binding.state === "loading")
    return (
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton height={16} width="40%" />
        <Skeleton height={12} width="20%" />
      </div>
    );
  if (binding.state === "bound")
    return (
      <div className="min-w-0">
        <p className="truncate text-[16px] font-semibold text-ink">{binding.source.repository}</p>
        <p className="mt-0.5 flex items-center gap-1.5 font-mono text-[13px] text-ink-mute">
          <GitBranch aria-hidden="true" className="h-3.5 w-3.5" />
          {binding.source.ref}
        </p>
      </div>
    );
  const line =
    binding.state === "restricted"
      ? "Only workspace admins can see which repository this project uses."
      : binding.state === "error"
        ? binding.message
        : "Connect GitHub to follow pushes to this project.";
  return (
    <div className="min-w-0">
      <p className="text-[16px] font-semibold text-ink">
        {binding.state === "restricted" ? "Repository hidden" : "No repository connected"}
      </p>
      <p className="mt-0.5 text-[13.5px] text-ink-mute">
        {line}{" "}
        {binding.state !== "restricted" && (
          <Link href={setupHref} className="font-semibold text-signal-text underline-offset-4 hover:underline">
            Connect a repository
          </Link>
        )}
      </p>
    </div>
  );
}
