"use client";
/**
 * 45 Source activity (state 2): one GitHub delivery — what was pushed, what
 * happened to it, the delivery report, and Retry delivery.
 *
 * Entirely example data (`sources.delivery`, `sources.pushes`): Zenith doesn't
 * receive GitHub pushes yet. Retry goes through `sources.retryDelivery`, which
 * changes nothing and says so.
 */
import { useId, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, RotateCcw } from "lucide-react";
import { sources } from "@/lib/stubs/sources";
import { deliveryDateLine, shortSha, utcClock } from "@/lib/view/deploys-source";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { Skeleton } from "@/components/ui/skeleton";
import { PageLayout } from "@/components/flow/page-layout";
import { DetailCard } from "@/components/flow/detail-card";
import { PageHeader } from "@/components/screens/page-header";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { buildProjectHref } from "@/components/shell/use-project-href";
import { useSelectedEnv } from "@/components/screens/project-data";
import { useStubAction, useStubRead } from "@/components/screens/use-stub";
import { useShell } from "@/components/shell/shell-context";
import { roleAllows, roleReason, useRequiredRole } from "@/components/deploy/caller-role";
import { PushStatusPill, useStableNow } from "../source-shared";

const RETRY_NOTE = "Retrying sends the same GitHub event again. It won’t deploy an older commit.";

export function DeliveryView() {
  const { projectId, slug, env } = useSelectedEnv();
  const router = useRouter();
  const raw = useParams<{ deliveryId: string }>().deliveryId;
  // Next already decoded the path segment; decoding a literal "%" again can throw.
  const deliveryId = raw ?? "";
  const now = useStableNow();
  const { boot } = useShell();
  const required = useRequiredRole("deploy.apply", "editor");
  const allowed = roleAllows(boot, required);
  const [reportOpen, setReportOpen] = useState(false);
  const reportId = useId();

  const pushes = useStubRead(sources.pushes, projectId, { status: "all" }, { now });
  const delivery = useStubRead(sources.delivery, projectId, deliveryId, { now });
  const retry = useStubAction(sources.retryDelivery);
  const backHref = buildProjectHref(slug, "deploys/source", { env: env?.id });

  const known = pushes.data?.pushes.some((p) => p.deliveryId === deliveryId);
  const d = known ? delivery.data : undefined;

  if (pushes.data && !known)
    return (
      <PageLayout width="narrow">
        <PageHeader back={{ href: backHref, label: "Source activity" }} title="Delivery details" />
        <EmptyState
          title="Delivery not found"
          body="This delivery isn't in the project's recent pushes. Pick one from Source activity."
          action={
            <Button variant="quiet" onClick={() => router.push(backHref)}>
              Back to Source activity
            </Button>
          }
        />
      </PageLayout>
    );

  const explanation = d
    ? d.status === "failed"
      ? `${d.reason ?? "The delivery failed."} ${RETRY_NOTE}`
      : d.status === "skipped"
        ? (d.reason ?? "Zenith didn't deploy this push.")
        : "Zenith received this push and started a deployment."
    : undefined;

  return (
    <PageLayout width="narrow">
      <PageHeader
        back={{ href: backHref, label: "Source activity" }}
        secondaryActions={d ? <span className="font-mono text-[13px] text-ink-mute">{d.displayId}</span> : undefined}
        title="Delivery details"
        meta={d ? [deliveryDateLine(d.at, now), <ExampleDataChip key="x" label={sources.delivery.info.label} />] : undefined}
        className="!mb-5 sm:!mb-6"
      />

      {!d ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton height={24} width="50%" />
          <Skeleton height={240} />
        </div>
      ) : (
        <>
          <DetailCard
            title={d.message}
            trailing={<PushStatusPill status={d.status} />}
            divided={false}
          >
            <p className="-mt-2 border-b border-line pb-4 text-[14px] text-ink-mute">{explanation}</p>
            <KeyValueList divided aria-label="Delivery">
              <KeyValueRow label="Repository" value={d.repository} mono className="py-3" />
              <KeyValueRow label="Branch" value={d.branch} mono className="py-3" />
              <KeyValueRow label="Commit" value={shortSha(d.sha)} mono className="py-3" />
              <KeyValueRow label="Pushed by" value={d.author} className="py-3" />
            </KeyValueList>
            <div className="border-t border-line pt-3">
              <button
                type="button"
                aria-expanded={reportOpen}
                aria-controls={reportId}
                onClick={() => setReportOpen((v) => !v)}
                className="-mx-1.5 inline-flex min-h-8 items-center gap-2 rounded-ctl px-1.5 text-[14px] font-semibold text-ink hover:bg-inset [@media(pointer:coarse)]:min-h-11"
              >
                {reportOpen ? (
                  <ChevronDown aria-hidden="true" className="h-4 w-4 text-ink-mute" />
                ) : (
                  <ChevronRight aria-hidden="true" className="h-4 w-4 text-ink-mute" />
                )}
                Delivery report
              </button>
              {reportOpen && (
                <ol id={reportId} className="mt-2 space-y-1.5 rounded-ctl bg-inset px-3 py-2.5 font-mono text-[12.5px] text-ink-mute">
                  {d.report.map((line, i) => (
                    <li key={i} className="flex gap-3">
                      <span className="shrink-0 text-ink-faint">{utcClock(line.at)} UTC</span>
                      <span className="min-w-0 [overflow-wrap:anywhere] text-ink">{line.line}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </DetailCard>

          {d.status === "failed" && (
            <div className="mt-5 flex flex-col items-stretch gap-2 sm:items-end">
              <Button
                variant="primary"
                size="lg"
                icon={<RotateCcw className="h-4 w-4" />}
                busy={retry.pending}
                disabled={!allowed}
                disabledReason={allowed ? undefined : roleReason(boot, required, "Retrying a delivery")}
                onClick={() => void retry.run(projectId, d.deliveryId)}
              >
                Retry delivery
              </Button>
              {!allowed && (
                <p className="text-[12.5px] text-ink-mute sm:text-right">
                  {roleReason(boot, required, "Retrying a delivery")}
                </p>
              )}
            </div>
          )}
        </>
      )}
    </PageLayout>
  );
}
