"use client";
/**
 * 49 Deployment readiness, state 2 — "Release plan": the service-level summary
 * of the real changeset (`groupChangeItems`) against the selected environment.
 * The resource-level plan is 35b (`/p/[slug]/plan`).
 */
import Link from "next/link";
import { ArrowLeft, Pencil } from "lucide-react";
import { PageLayout, TwoColumn } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { MonthlyEstimateCard } from "../readiness/_shared/estimate-card";
import { LinkButton } from "../readiness/_shared/link-button";
import { ReleaseRowList, TechnicalDetails } from "../readiness/_shared/release-rows";
import { NoEnvironment, ReleaseSkeleton } from "../readiness/_shared/states";
import { useRelease } from "../readiness/_shared/use-release";

export function ReleasePlanScreen() {
  const r = useRelease();
  if (!r.env) return <NoEnvironment title="Release plan" />;

  const header = (
    <PageHeader
      back={{ href: r.href("draft/readiness"), label: "Readiness" }}
      secondaryActions={
        <LinkButton href={r.href("draft")} icon={<Pencil aria-hidden="true" strokeWidth={1.75} />}>
          Edit draft
        </LinkButton>
      }
      title="Release plan"
      meta={r.meta}
    />
  );

  if (!r.estimate || !r.step)
    return (
      <PageLayout>
        {header}
        <ReleaseSkeleton label="Loading the release plan" />
      </PageLayout>
    );

  return (
    <PageLayout>
      {header}
      <TwoColumn
        asideLabel="Monthly estimate"
        main={
          <section aria-labelledby="resource-changes">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-4">
              <h2 id="resource-changes" className="text-[18px] font-semibold text-ink">
                Resource changes
              </h2>
              <span className="text-[13px] text-ink-mute">{r.step.label}</span>
            </div>
            {r.rows.length === 0 ? (
              <p className="border-t border-line py-6 text-[14px] text-ink-mute">
                {r.env.deployedRevisionId
                  ? `No changes — ${r.envName} already runs the draft.`
                  : `The draft is empty — add a service to release it to ${r.envName}.`}
              </p>
            ) : (
              <>
                <ReleaseRowList rows={r.rows} />
                <TechnicalDetails rows={r.rows} />
              </>
            )}
            <p className="mt-4 text-[13px] text-ink-mute">
              Need every resource?{" "}
              <Link href={r.href("plan")} className="font-medium text-signal-text hover:underline">
                Open the infrastructure plan
              </Link>
            </p>
          </section>
        }
        aside={
          <MonthlyEstimateCard estimate={r.estimate}>
            <div className="border-t border-line pt-4 text-[13px] leading-5 text-ink-mute">
              {r.hosting && (
                <p>{r.hosting}</p>
              )}
              <p className="mt-2">Existing services stay online until the new revision passes its checks.</p>
            </div>
            <LinkButton href={r.href("draft/readiness")} icon={<ArrowLeft aria-hidden="true" strokeWidth={1.75} />} block>
              Back to checks
            </LinkButton>
          </MonthlyEstimateCard>
        }
      />
    </PageLayout>
  );
}
