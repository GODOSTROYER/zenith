"use client";
/**
 * 38 Restore a revision (state 1): pick an earlier successful release of the
 * selected environment, see what changes, and review the restore.
 *
 * Real: the live revision, the release list (`GET /api/projects/:id/revisions`
 * with `deployedTo`, plus the environment's succeeded deployments), the
 * capacity diff (both manifests from `GET /api/revisions/:id`), the monthly
 * estimate and the data sentence (the `deploy.rollback` plan), the resource
 * changes (`CompareView`), and the restore itself (`deploy.rollback` through
 * the same plan-first `RollbackDialog` the Revisions page uses). On success the
 * page moves to the rollback deployment (state 2, `/deploys/<id>`).
 *
 * Example data: commit ids (`revisions.commit` — commits aren't recorded with
 * revisions yet), labelled once per region.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight, CircleCheck, History, ShieldCheck, TriangleAlert } from "lucide-react";
import type { ActionPlan, ActionResult } from "@/lib/actions/core";
import { planAction, useJson } from "@/lib/client/api";
import type { Environment, Revision } from "@/lib/domain/types";
import { revisions as revisionStubs } from "@/lib/stubs/revisions";
import {
  capacityRows,
  capacityText,
  clockTime,
  dayLabel,
  estimateUnchanged,
  monthlyEstimate,
  pickRestoreTarget,
  planDataNotes,
  restorableReleases,
  type ReleaseRow,
} from "@/lib/view/deploys-restore";
import { liveRevision } from "@/lib/view/deploy-phases";
import { money } from "@/lib/view/cost";
import { cx } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { ChoiceCard, ChoiceGroup } from "@/components/ui/choice-card";
import { EmptyState } from "@/components/ui/empty-state";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { ErrorNote } from "@/components/screens/action-confirm";
import { useSelectedEnv, type RevisionMeta } from "@/components/screens/project-data";
import { useStubRead } from "@/components/screens/use-stub";
import { useShell } from "@/components/shell/shell-context";
import { roleAllows, roleReason, useRequiredRole } from "@/components/deploy/caller-role";
import { useRevisions } from "../../revisions/use-revisions";
import { CompareView } from "../../revisions/compare";
import { RollbackDialog } from "../../revisions/dialogs";

/** The wire row carries `deployedTo`; `RevisionMeta` (shell, frozen) does not type it yet. */
type Release = RevisionMeta & ReleaseRow;

const COMMIT_LABEL = "Example commits — commits aren't recorded with revisions yet";

export function RestoreView() {
  const { data, env, projectId, slug } = useSelectedEnv();
  const router = useRouter();
  const params = useSearchParams();
  const requested = params.get("to");
  const deploysHref = `/p/${slug}/deploys`;

  const list = useRevisions(projectId, data.revisions.length);
  const succeeded = useJson<{ deployments: { revisionId: string }[] }>(
    env ? `/api/environments/${encodeURIComponent(env.id)}/deployments?status=succeeded&limit=200` : null
  );

  const rows = list.revisions as Release[];
  const live = liveRevision(env, rows.length ? rows : (data.revisions as Release[]));
  const releases = useMemo(
    () =>
      env
        ? restorableReleases(rows, {
            environmentId: env.id,
            liveRevisionId: env.deployedRevisionId,
            succeededRevisionIds: succeeded.data?.deployments.map((d) => d.revisionId),
          })
        : [],
    [rows, env, succeeded.data]
  );

  const [chosen, setChosen] = useState<string | null>(requested);
  const { target, requestedUnavailable } = pickRestoreTarget(releases, chosen);

  const choose = (id: string) => {
    setChosen(id);
    const next = new URLSearchParams(params.toString());
    next.set("to", id);
    router.replace(`?${next.toString()}`, { scroll: false });
  };

  const header = (
    <PageHeader
      back={{ href: deploysHref, label: "Deploys" }}
      title="Restore a revision"
      meta={
        live && env ? (
          <StatusBadge tone="ok">
            <span className="font-semibold text-ink">Revision {live.number}</span>{" "}
            <span className="font-normal text-ink-mute">is live in {env.name}</span>
          </StatusBadge>
        ) : undefined
      }
    />
  );

  const loading = (list.loading && rows.length === 0) || (succeeded.loading && !succeeded.data);
  const error = list.error ?? succeeded.error;

  let body: ReactNode;
  if (!env) {
    body = (
      <EmptyState
        icon={<History className="h-5 w-5" />}
        title="No environment yet"
        body="Add an environment and deploy to it before restoring a revision."
        action={<Button variant="quiet" onClick={() => router.push(deploysHref)}>Go to Deploys</Button>}
      />
    );
  } else if (!env.deployedRevisionId) {
    body = (
      <EmptyState
        icon={<History className="h-5 w-5" />}
        title={`Nothing is live in ${env.name}`}
        body="A restore switches the live revision back to an earlier release. Deploy to this environment first, or pick another environment."
        action={<Button variant="quiet" onClick={() => router.push(deploysHref)}>Go to Deploys</Button>}
      />
    );
  } else if (error && rows.length === 0) {
    body = (
      <ErrorNote error={error} className="max-w-xl" />
    );
  } else if (loading) {
    body = <RestoreSkeleton />;
  } else if (releases.length === 0) {
    body = (
      <EmptyState
        icon={<History className="h-5 w-5" />}
        title="No earlier releases to restore"
        body={`Only successful releases can be restored, and ${env.name} has had no successful release before revision ${live?.number ?? "—"}.`}
        action={<Button variant="quiet" onClick={() => router.push(deploysHref)}>Back to Deploys</Button>}
      />
    );
  } else {
    body = (
      <RestoreBody
        env={env}
        environments={data.environments}
        projectId={projectId}
        slug={slug}
        live={live}
        releases={releases}
        target={target!}
        requestedUnavailable={requestedUnavailable}
        requestedId={chosen}
        onChoose={choose}
        hasMore={list.hasMore}
        loadingMore={list.loading}
        onLoadMore={list.loadMore}
        allRevisions={rows}
      />
    );
  }

  return (
    <PageLayout width="view">
      {header}
      {body}
    </PageLayout>
  );
}

function RestoreSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-10 lg:grid-cols-[356px_minmax(0,1fr)] lg:gap-16" aria-busy="true">
      <div className="space-y-3">
        <Skeleton height={24} width="50%" />
        <Skeleton height={132} />
        <Skeleton height={132} />
      </div>
      <div className="space-y-3">
        <Skeleton height={28} width="45%" />
        <Skeleton height={16} width="60%" />
        <Skeleton height={210} />
      </div>
    </div>
  );
}

/* ------------------------------ populated -------------------------------- */

function RestoreBody({
  env,
  environments,
  projectId,
  slug,
  live,
  releases,
  target,
  requestedUnavailable,
  requestedId,
  onChoose,
  hasMore,
  loadingMore,
  onLoadMore,
  allRevisions,
}: {
  env: Environment;
  environments: Environment[];
  projectId: string;
  slug: string;
  live: Release | null;
  releases: Release[];
  target: Release;
  requestedUnavailable: boolean;
  requestedId: string | null;
  onChoose: (id: string) => void;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  allRevisions: Release[];
}) {
  const router = useRouter();
  const { boot } = useShell();
  const required = useRequiredRole("deploy.rollback", "editor");
  const allowed = roleAllows(boot, required);
  const [reviewing, setReviewing] = useState(false);
  const [showChanges, setShowChanges] = useState(false);

  // The real rollback plan: cost, data sentence, refusal.
  const [plan, setPlan] = useState<ActionPlan>();
  const [planError, setPlanError] = useState<unknown>();
  useEffect(() => {
    let alive = true;
    setPlan(undefined);
    setPlanError(undefined);
    planAction("deploy.rollback", {
      input: { environmentId: env.id, toRevisionId: target.id },
      scope: { projectId, environmentId: env.id },
    })
      .then((p) => alive && setPlan(p))
      .catch((e: unknown) => alive && setPlanError(e));
    return () => {
      alive = false;
    };
  }, [env.id, env.deployedRevisionId, target.id, projectId]);

  const liveIn = useMemo(() => {
    const map = new Map<string, Environment[]>();
    for (const e of environments) {
      if (!e.deployedRevisionId) continue;
      map.set(e.deployedRevisionId, [...(map.get(e.deployedRevisionId) ?? []), e]);
    }
    return map;
  }, [environments]);

  const compareIds = useMemo(() => (live ? [live.id, target.id] : [target.id]), [live, target.id]);
  useEffect(() => setShowChanges(false), [target.id]);

  const reviewReason = !allowed
    ? roleReason(boot, required, "Restoring a revision")
    : plan?.blocked
      ? plan.blocked
      : undefined;

  // "Your data stays in place" is only said when the plan raises nothing else
  // about the change: a refused plan or an extra warning (a stateful removal)
  // turns the heading into a prompt to read them.
  const dataAtRisk = Boolean(plan?.blocked) || planDataNotes(plan).other.length > 0;

  const onDone = (result: ActionResult) => {
    const id = (result.data as { deploymentId?: string } | undefined)?.deploymentId;
    router.push(id ? `/p/${slug}/deploys/${encodeURIComponent(id)}` : `/p/${slug}/deploys`);
  };

  return (
    <>
      <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[356px_minmax(0,1fr)] lg:gap-16">
        <section aria-labelledby="restore-releases" className="min-w-0">
          {/* The chip sits beside the title, not at the right edge: its tooltip is
              laid out even while hidden and would widen a phone page there. */}
          <div className="mb-4 flex min-h-8 flex-wrap items-center gap-3">
            <h2 id="restore-releases" className="text-[17px] font-semibold leading-6 text-ink">
              Earlier releases
            </h2>
            <ExampleDataChip label={COMMIT_LABEL} />
          </div>
          {requestedUnavailable && requestedId && (
            <Callout tone="info" compact className="mb-3">
              The revision in the link can&apos;t be restored to {env.name}: it is live, or it never deployed
              there successfully. Showing the newest earlier release instead.
            </Callout>
          )}
          <ChoiceGroup
            value={target.id}
            onChange={onChoose}
            labelledBy="restore-releases"
            layout="stack"
            indicator="check"
          >
            {releases.map((r) => (
              <ReleaseCard key={r.id} release={r} projectId={projectId} />
            ))}
          </ChoiceGroup>
          {hasMore && (
            <Button variant="ghost" size="sm" className="mt-3" busy={loadingMore} onClick={onLoadMore}>
              Load older releases
            </Button>
          )}
          <p className="mt-5 text-[13.5px] text-ink-mute">Only successful releases can be restored.</p>
        </section>

        <section aria-labelledby="restore-compare" className="min-w-0">
          <h2 id="restore-compare" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[22px] font-semibold leading-8 text-ink">
            {live && <span className="text-ink-mute">Revision {live.number}</span>}
            {live && <ArrowRight aria-label="to" className="h-4 w-4 text-ink-mute" />}
            <span>Revision {target.number}</span>
          </h2>
          <p className="mt-1.5 text-[14px] text-ink-mute [overflow-wrap:anywhere]">{target.message}</p>

          <CompareCard projectId={projectId} live={live} target={target} plan={plan} planError={planError} />

          <div className="mt-7">
            {dataAtRisk ? (
              <p className="flex items-center gap-2 text-[15px] font-semibold text-ink">
                <TriangleAlert aria-hidden="true" className="h-4 w-4 text-warn" />
                Check what happens to your data
              </p>
            ) : (
              <p className="flex items-center gap-2 text-[15px] font-semibold text-ink">
                <ShieldCheck aria-hidden="true" className="h-4 w-4 text-ok" />
                Your data stays in place
              </p>
            )}
            <DataSentence plan={plan} planError={planError} />
          </div>

          {plan?.blocked && (
            <Callout tone="err" className="mt-4">
              {plan.blocked}
            </Callout>
          )}
          {planError ? <ErrorNote error={planError} className="mt-4" /> : null}

          <Button
            variant="link"
            className="mt-4"
            aria-expanded={showChanges}
            onClick={() => setShowChanges((v) => !v)}
            icon={
              showChanges ? (
                <ChevronDown aria-hidden="true" className="order-last h-4 w-4" />
              ) : (
                <ChevronRight aria-hidden="true" className="order-last h-4 w-4" />
              )
            }
          >
            View resource changes
          </Button>
          {showChanges && live && (
            <CompareView
              ids={compareIds}
              label={`r${live.number} → r${target.number}`}
              revisions={allRevisions}
              onClose={() => setShowChanges(false)}
            />
          )}
        </section>
      </div>

      <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <Button variant="quiet" size="lg" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => router.push(`/p/${slug}/deploys`)}>
          Deploys
        </Button>
        <Button
          variant="primary"
          size="lg"
          icon={<ArrowRight className="h-4 w-4" />}
          className="max-sm:flex-1"
          disabled={Boolean(reviewReason)}
          disabledReason={reviewReason}
          onClick={() => setReviewing(true)}
        >
          Review restore
        </Button>
      </div>
      {!allowed && reviewReason && (
        <p className="mt-2 text-right text-[12.5px] text-ink-mute max-sm:text-left">{reviewReason}</p>
      )}

      <RollbackDialog
        env={env}
        projectId={projectId}
        target={reviewing ? target : undefined}
        liveIn={liveIn}
        title={`Restore revision ${target.number} to ${env.name}`}
        confirmLabel={`Restore revision ${target.number}`}
        onClose={() => setReviewing(false)}
        onDone={onDone}
      />
    </>
  );
}

function ReleaseCard({ release, projectId }: { release: Release; projectId: string }) {
  const commit = useStubRead(revisionStubs.commit, { projectId, revisionId: release.id });
  const sha = commit.data?.sha;
  return (
    <ChoiceCard
      value={release.id}
      icon={<CircleCheck className="text-ok" />}
      title={`Revision ${release.number}`}
      className="items-start"
      description={
        <>
          <span className="block text-[13.5px] text-ink-mute [overflow-wrap:anywhere] max-sm:hidden">{release.message}</span>
          <span className="mt-1.5 block font-mono text-[12.5px] text-ink-mute">
            {sha ?? `r${release.number}`} · {clockTime(release.createdAt)}
          </span>
          <span className="block text-[13px] text-ink-mute">
            {release.author.name} · {dayLabel(release.createdAt)}
          </span>
        </>
      }
    />
  );
}

function CompareCard({
  projectId,
  live,
  target,
  plan,
  planError,
}: {
  projectId: string;
  live: Release | null;
  target: Release;
  plan: ActionPlan | undefined;
  planError: unknown;
}) {
  const from = useJson<{ revision: Revision }>(live ? `/api/revisions/${encodeURIComponent(live.id)}` : null);
  const to = useJson<{ revision: Revision }>(`/api/revisions/${encodeURIComponent(target.id)}`);
  const commit = useStubRead(revisionStubs.commit, { projectId, revisionId: target.id });
  const rows =
    to.data && (from.data || !live) ? capacityRows(from.data?.revision.manifest, to.data.revision.manifest) : undefined;
  const estimate = monthlyEstimate(plan);
  const unchanged = estimateUnchanged(plan);

  return (
    <div className="mt-6 rounded-card border border-line bg-bg2 px-5 py-2 sm:px-6">
      <KeyValueList divided aria-label={`Revision ${live?.number ?? "—"} compared with revision ${target.number}`}>
        <KeyValueRow
          label="Commit"
          value={
            <span className="inline-flex items-center gap-2">
              <ExampleDataChip label={commit.data ? revisionStubs.commit.info.label : COMMIT_LABEL} />
              <span className="font-mono text-[13px]">{commit.data?.sha ?? `r${target.number}`}</span>
            </span>
          }
          className="py-3.5"
        />
        {from.error || to.error ? (
          <div className="py-3.5">
            <ErrorNote error={from.error ?? to.error} />
          </div>
        ) : !rows ? (
          <div className="py-3.5">
            <Skeleton height={16} />
          </div>
        ) : (
          rows.map((r) => (
            <KeyValueRow
              key={r.serviceId}
              label={r.label}
              value={<span className={cx(r.changed && "text-signal-text")}>{capacityText(r)}</span>}
              className="py-3.5"
            />
          ))
        )}
        <KeyValueRow
          label="Monthly estimate"
          className="py-3.5"
          value={
            plan ? (
              estimate ? (
                <span className="tnum">
                  {money(estimate.before)} → {money(estimate.after, { perMonth: true })}{" "}
                  <span className="font-normal text-ink-mute">est.</span>
                </span>
              ) : (
                <span className="tnum">
                  {money(plan.costDeltaUsd, { perMonth: true, sign: true })}{" "}
                  <span className="font-normal text-ink-mute">est.</span>
                </span>
              )
            ) : planError ? (
              <span className="text-ink-mute">Not available</span>
            ) : (
              <Skeleton height={14} width={96} />
            )
          }
        />
      </KeyValueList>
      {plan && (
        <p className="border-t border-line py-3.5 text-[13.5px] text-ink-mute">
          {unchanged
            ? "No change to your monthly estimate."
            : `${plan.costDeltaUsd > 0 ? "Raises" : "Lowers"} your monthly estimate by ${money(Math.abs(plan.costDeltaUsd))} (est.).`}
        </p>
      )}
    </div>
  );
}

function DataSentence({ plan, planError }: { plan: ActionPlan | undefined; planError: unknown }) {
  if (!plan && !planError)
    return (
      <div className="mt-2">
        <Skeleton height={14} width="70%" />
      </div>
    );
  const notes = planDataNotes(plan);
  return (
    <>
      <p className="mt-1.5 text-[14px] text-ink-mute">
        {notes.data ??
          "A restore deploys an earlier system definition through a new deployment. Deleted or changed application data is not recovered."}
      </p>
      {notes.other.length > 0 && (
        <Callout tone="warn" compact className="mt-3">
          <ul className="space-y-1">
            {notes.other.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Callout>
      )}
    </>
  );
}
