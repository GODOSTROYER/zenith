"use client";
/**
 * Real project-source binding is read-only here. Automatic deployment is not
 * connected to a GitHub webhook. The explicit demo has a separate offline fixture.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { GitBranch, History } from "lucide-react";
import { ApiError, api } from "@/lib/client/api";
import { EmptyState } from "@/components/ui/empty-state";
import { IconTile } from "@/components/ui/icon-tile";
import { SectionHeader } from "@/components/ui/section-header";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { ServiceMark } from "@/components/marks";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { buildProjectHref } from "@/components/shell/use-project-href";
import { useSelectedEnv } from "@/components/screens/project-data";
import { PUSHES_UNAVAILABLE } from "./source-shared";
import { GithubStagingFixturePanel } from "./staging-fixture-panel";

interface ProjectSource {
  repository: string;
  ref: string;
}

type Binding =
  | { state: "loading" }
  | { state: "bound"; source: ProjectSource }
  | { state: "none" }
  | { state: "restricted" }
  | { state: "error" };

/** The project's repository binding, read the way the Repository page reads it. */
function useProjectSource(projectId: string, workspaceId: string) {
  const [binding, setBinding] = useState<Binding>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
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
        if (out?.source === null) setBinding({ state: "none" });
        else if (typeof out?.source?.repository === "string" && out.source.repository.trim()
          && typeof out.source.ref === "string" && out.source.ref.trim())
          setBinding({ state: "bound", source: out.source });
        else setBinding({ state: "error" });
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        if (e instanceof ApiError && (e.status === 403 || e.status === 401)) setBinding({ state: "restricted" });
        else setBinding({ state: "error" });
      });
    return () => controller.abort();
  }, [projectId, workspaceId, attempt]);
  return { binding, retry: () => setAttempt((current) => current + 1) };
}

export function SourceView({ fixtureEnabled = false }: { fixtureEnabled?: boolean }) {
  const { data, projectId, slug, env } = useSelectedEnv();
  const scopeKey = JSON.stringify([data.project.workspaceId, projectId]);
  return (
    <PageLayout width="view">
      <PageHeader
        back={{ href: buildProjectHref(slug, "deploys", { env: env?.id }), label: "Deploys" }}
        title="Source activity"
        meta={fixtureEnabled ? "Rehearse a push-driven staging deployment with fixture data." : "View the repository attached to this project."}
      />
      {fixtureEnabled ? <GithubStagingFixturePanel key={scopeKey} /> : <LiveSourceActivity key={scopeKey} />}
    </PageLayout>
  );
}

function LiveSourceActivity() {
  const { data, projectId, slug, env } = useSelectedEnv();
  const { binding, retry } = useProjectSource(projectId, data.project.workspaceId);
  return (
    <>
      <section
        aria-label="Repository"
        className="grid grid-cols-1 gap-x-8 rounded-card border border-line bg-bg2 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] sm:items-center sm:px-6 sm:py-5"
      >
        <div className="flex min-w-0 items-center gap-4 pb-4 max-sm:border-b max-sm:border-line sm:pb-0">
          <IconTile size={46}><ServiceMark kind="github" size={24} /></IconTile>
          <RepositoryLine binding={binding} onRetry={retry} setupHref={buildProjectHref(slug, "setup/github", { env: env?.id })} />
        </div>
        <div className="flex items-center justify-between gap-4 max-sm:pt-4">
          <div>
            <p className="text-[15px] font-semibold text-ink">Automatic deploys</p>
            <p className="text-[13px] text-ink-mute">Push-triggered deployment is not connected.</p>
          </div>
          <StatusBadge tone="idle" variant="pill">Off</StatusBadge>
        </div>
      </section>
      <section aria-labelledby="recent-pushes" className="mt-10">
        <SectionHeader as="h2" id="recent-pushes" title="Recent pushes" icon={<History />} />
        <EmptyState title="Push history is unavailable" body={PUSHES_UNAVAILABLE} />
      </section>
    </>
  );
}

function RepositoryLine({ binding, setupHref, onRetry }: { binding: Binding; setupHref: string; onRetry: () => void }) {
  if (binding.state === "loading")
    return (
      <div className="min-w-0 flex-1 space-y-2" role="status" aria-busy="true">
        <span className="sr-only">Loading repository</span>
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
  if (binding.state === "error")
    return (
      <div className="min-w-0">
        <p className="text-[16px] font-semibold text-ink" role="status">Repository could not be loaded</p>
        <p className="mt-0.5 text-[13.5px] text-ink-mute">
          The current connection is unknown.{" "}
          <button type="button" onClick={onRetry} className="font-semibold text-signal-text underline-offset-4 hover:underline">Retry</button>
        </p>
      </div>
    );
  const line =
    binding.state === "restricted"
      ? "Only workspace admins can see which repository this project uses."
      : "Connect GitHub to use a repository as a project source.";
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
