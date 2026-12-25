"use client";
/**
 * What this deployment builds from GitHub, on the review page: the exact source, everything Zenith assumed or could
 * not find, and one explicit confirmation per service. Deploy stays off until the list is confirmed, while access is
 * revoked, and while the list can't be read.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { DetailCard } from "@/components/flow/detail-card";
import { ServiceMark } from "@/components/marks";
import { FindingsList, OpenQuestions, RevokeEffects, SourceFactsList } from "@/components/sources/import-review";
import { sourceError } from "@/components/sources/repository-picker";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Skeleton } from "@/components/ui/skeleton";
import { TimeAgo } from "@/components/ui/time-ago";
import { acknowledgeImport, inspectImport, readImportReview } from "@/lib/client/setup-github";
import { importReviewBlock, sourceAccessBlock, type ImportReviewService } from "@/lib/view/setup-import-review";
import { LinkButton } from "../_parts/link-button";

export interface ImportReviewState {
  needed: boolean;
  services: ImportReviewService[] | undefined;
  error?: string;
  /** why Deploy is off because of this review */
  block?: string;
  /** service ids being inspected now */
  inspecting: ReadonlySet<string>;
  inspectErrors: Readonly<Record<string, string>>;
  reload: () => void;
  inspect: (serviceId: string) => void;
  confirm: (service: ImportReviewService) => Promise<string | undefined>;
  /** read again right before deploying; returns why it must not start */
  recheck: () => Promise<string | undefined>;
}

const CHECKING = "Checking what will be built…";

export function useImportReview({ workspaceId, projectId, serviceIds, draftKey, isAdmin }: { workspaceId: string; projectId: string; serviceIds: string[]; draftKey: string | undefined; isAdmin: boolean }): ImportReviewState {
  const wanted = serviceIds.join(",");
  const needed = serviceIds.length > 0;
  // The answer belongs to one draft: another draft never shows, or unlocks, on the previous one's review.
  const key = `${workspaceId}:${projectId}:${draftKey ?? ""}:${wanted}`;
  const [read, setRead] = useState<{ key: string; services?: ImportReviewService[]; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  const [inspecting, setInspecting] = useState<ReadonlySet<string>>(new Set());
  const [inspectErrors, setInspectErrors] = useState<Record<string, string>>({});
  const tried = useRef(new Set<string>());
  const live = useRef(key);
  live.current = key;
  const pick = useCallback((services: ImportReviewService[]) => { const ids = wanted.split(","); return services.filter(s => ids.includes(s.serviceId)); }, [wanted]);

  useEffect(() => {
    if (!needed) return;
    const controller = new AbortController();
    readImportReview(workspaceId, projectId, controller.signal)
      .then(out => !controller.signal.aborted && setRead({ key, services: pick(out.services) }))
      .catch((error: unknown) => !controller.signal.aborted && setRead({ key, error: sourceError(error) }));
    return () => controller.abort();
  }, [needed, workspaceId, projectId, key, attempt, pick]);

  const inspect = useCallback((serviceId: string) => {
    setInspecting(prior => new Set(prior).add(serviceId));
    setInspectErrors(({ [serviceId]: _gone, ...rest }) => rest);
    inspectImport(workspaceId, { projectId, serviceId })
      .then(out => { if (live.current === key) setRead({ key, services: pick(out.services) }); })
      .catch((error: unknown) => setInspectErrors(prior => ({ ...prior, [serviceId]: sourceError(error) })))
      .finally(() => setInspecting(prior => { const next = new Set(prior); next.delete(serviceId); return next; }));
  }, [workspaceId, projectId, key, pick]);

  const current = read?.key === key ? read : undefined;
  // A draft edited elsewhere has no findings yet. An admin's visit reads the pinned commit once, by itself.
  useEffect(() => {
    if (!isAdmin) return;
    for (const s of current?.services ?? []) {
      const once = `${s.serviceId}:${s.acknowledgementDigest}`;
      if (s.status === "missing" && s.commitSha && s.dockerfile && s.access.state === "connected" && !tried.current.has(once)) { tried.current.add(once); inspect(s.serviceId); }
    }
  }, [current, isAdmin, inspect]);

  const missing = current?.services ? serviceIds.some(id => !current.services!.some(s => s.serviceId === id)) : false;
  const block = !needed ? undefined : current?.error ? "What will be built couldn't be read. Retry below before deploying."
    : !current?.services || inspecting.size > 0 ? CHECKING
      : missing ? "The draft changed. Refresh before deploying." : importReviewBlock(current.services);
  return {
    needed, services: current?.services, ...(current?.error ? { error: current.error } : {}), ...(block ? { block } : {}), inspecting, inspectErrors,
    reload: () => { setRead(undefined); setAttempt(n => n + 1); }, inspect,
    async confirm(service) {
      try {
        const out = await acknowledgeImport(workspaceId, { projectId, serviceId: service.serviceId, digest: service.acknowledgementDigest });
        if (live.current === key) setRead({ key, services: pick(out.services) });
        return undefined;
      } catch (error) { setAttempt(n => n + 1); return sourceError(error); }
    },
    async recheck() {
      if (!needed) return undefined;
      try {
        const services = pick((await readImportReview(workspaceId, projectId)).services);
        if (live.current !== key) return "The draft changed. Review it again before deploying.";
        setRead({ key, services });
        return importReviewBlock(services);
      } catch (error) { return `Nothing was deployed. ${sourceError(error)}`; }
    },
  };
}

/** `httpsEgress`: the target runs the app behind the AWS network rules, which allow outbound HTTPS and nothing else public. */
export function ImportReviewSections({ review, canConfirm, importHref, httpsEgress }: { review: ImportReviewState; canConfirm: boolean; importHref: string; httpsEgress: boolean }) {
  if (!review.needed) return null;
  if (review.error) return <Callout tone="err" className="mt-4" title="What will be built couldn't be read" actions={<Button size="sm" variant="quiet" onClick={review.reload}>Retry</Button>}>{review.error}</Callout>;
  if (!review.services) return (
    <div role="status" aria-label={CHECKING} className="mt-4 space-y-3 rounded-card border border-line bg-bg2 p-7"><Skeleton height={20} width="45%" /><Skeleton height={14} /><Skeleton height={14} width="75%" /></div>
  );
  return <>{review.services.map(s => <ServiceReview key={s.serviceId} service={s} review={review} canConfirm={canConfirm} importHref={importHref} />)}
    {httpsEgress && <Callout tone="info" className="mt-4" title="Your app can reach the internet over HTTPS">Other outbound traffic is blocked, except to this environment&apos;s own services.</Callout>}
  </>;
}

function ServiceReview({ service: s, review, canConfirm, importHref }: { service: ImportReviewService; review: ImportReviewState; canConfirm: boolean; importHref: string }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const inspecting = review.inspecting.has(s.serviceId), revoked = sourceAccessBlock(s), count = s.questions.length;
  const confirm = async () => { setBusy(true); setFailure(await review.confirm(s)); setBusy(false); };
  return (
    <section aria-label={`What ${s.name} builds`} className="mt-4">
      <DetailCard icon={<ServiceMark kind="github" size={26} />} title={`What ${s.name} builds`} subtitle={s.commitSha ? "This exact commit is built, even if the branch moves." : "Import it again to pin an exact commit."}
        footer={<div className="flex justify-center"><LinkButton href={importHref} variant="link" arrow>Change the source</LinkButton></div>}>
        <div className="space-y-5">
          <SourceFactsList facts={s} />
          {revoked && <Callout tone="err" title="Zenith lost access to this repository"><p>{revoked}</p><div className="mt-2"><RevokeEffects /></div></Callout>}
          {s.access.state === "connected" && s.access.lastCheck === "unconfirmed" && <Callout tone="warn" compact>GitHub couldn&apos;t confirm access just now{s.access.confirmedAt ? <>. It was last confirmed <TimeAgo iso={s.access.confirmedAt} /></> : ""}. The build stops if access is gone.</Callout>}
          {s.access.state === "not_connected" && <Callout tone="warn" compact>{s.repository} isn&apos;t connected to this workspace, so Zenith can&apos;t check it here.</Callout>}
          {inspecting ? <p role="status" className="rounded-ctl bg-inset px-3 py-2.5 text-[13px] text-ink-mute">Reading this commit&apos;s build files. Your code is not run.</p> : <>
            {review.inspectErrors[s.serviceId] && <Callout tone="err" title="This commit couldn't be checked" actions={<Button size="sm" variant="quiet" onClick={() => review.inspect(s.serviceId)}>Check again</Button>}>{review.inspectErrors[s.serviceId]}</Callout>}
            {count > 0 && (
              <section aria-label={`Open points for ${s.name}`} className="space-y-3 border-t border-line pt-4">
                <h3 className="text-[14px] font-semibold text-ink">Zenith is not sure about {count === 1 ? "1 thing" : `${count} things`}</h3>
                <OpenQuestions questions={s.questions} />
                <div aria-live="polite" className="space-y-2">
                  {s.acknowledged ? <p className="text-[13px] font-medium text-ok">Confirmed <TimeAgo iso={s.acknowledged.at} />. A change to the source or these points asks again.</p>
                    : <Button variant="quiet" busy={busy} disabled={!canConfirm} disabledReason={canConfirm ? undefined : "Ask someone with the Developer role to confirm these."} onClick={() => void confirm()}>
                      I&apos;ve read {count === 1 ? "this point" : `these ${count} points`} and accept {count === 1 ? "it" : "them"}</Button>}
                  {failure && <Callout tone="err" compact>{failure}</Callout>}
                </div>
              </section>
            )}
            {s.findings && <details className="border-t border-line pt-4"><summary className="cursor-pointer text-[13px] font-semibold text-signal-text">Variables, data stores and risks found in the code</summary>
              <div className="mt-3"><FindingsList findings={s.findings} supplied={new Set(s.suppliedEnv)} /></div></details>}
          </>}
        </div>
      </DetailCard>
    </section>
  );
}
