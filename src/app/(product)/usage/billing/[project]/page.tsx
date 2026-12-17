import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText } from "lucide-react";
import { db, runInStoreScope } from "@/lib/db/store";
import { currentWorkspace } from "@/lib/server/context";
import { PageLayout } from "@/components/flow/page-layout";
import { DetailCard } from "@/components/flow/detail-card";
import { PageHeader } from "@/components/screens/page-header";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { Chip } from "@/components/ui/chip";
import { FLAT_FALLBACK_LABEL, SimulatedChip } from "@/components/cost/cost-provenance";
import { money } from "@/lib/view/cost";
import { deriveWorkspaceHome } from "@/lib/server/workspace-home-estimate";
import type { EnvironmentCost } from "@/lib/view/workspace-home-model";
import {
  draftChangesSentence,
  envTitle,
  environmentCrumb,
  providerPhrase,
  servicesSentence,
} from "@/lib/view/workspace-home-usage";
import { HostingMarker } from "../../_parts/hosting";
import { PRIMARY_LINK, QUIET_LINK, TEXT_LINK } from "../../_parts/link-styles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Project costs" };

/** 42 state 2: one project's estimate, per environment (primary first), and its undeployed changes. */
export default async function ProjectCostsPage({ params }: { params: Promise<{ project: string }> }) {
  const { project: slug } = await params;
  return runInStoreScope(() => renderProjectCosts(slug));
}

async function renderProjectCosts(slug: string) {
  const workspace = await currentWorkspace();
  if (!workspace) notFound();
  const project = deriveWorkspaceHome(db(), workspace.id).projects.find((p) => p.slug === slug);
  if (!project) notFound();
  const [primary] = project.environments;
  const many = project.environments.length > 1;

  return (
    <PageLayout width="narrow">
      <div className="mx-auto max-w-[560px]">
        <PageHeader
          back={{ href: "/usage/billing", label: "Back" }}
          title={project.name}
          meta={primary ? environmentCrumb(primary) : ["No environments"]}
          metaSeparator="/"
          className="!mb-8"
        />

        <div className="space-y-4">
          {project.environments.length === 0 ? (
            <DetailCard title="Monthly estimate" trailing={<Estimate usd={0} />}>
              <p className="text-[14px] text-ink-mute">
                This project has no environment yet, so nothing is deployed.
                {project.workingUsd > 0 && <> Its draft would cost est. {money(project.workingUsd, { perMonth: true })} once deployed.</>}
              </p>
            </DetailCard>
          ) : (
            project.environments.map((env, i) => <EnvironmentCard key={env.id} env={env} titled={many} first={i === 0} />)
          )}

          <DetailCard
            icon={<FileText aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={1.75} />}
            title="Draft changes"
            divided={false}
          >
            {project.environments.length <= 1 ? (
              <DraftLine slug={project.slug} env={primary} />
            ) : (
              <KeyValueList aria-label="Draft changes per environment">
                {project.environments.map((env) => (
                  <KeyValueRow key={env.id} label={envTitle(env.name)} value={<DraftLine slug={project.slug} env={env} compact />} />
                ))}
              </KeyValueList>
            )}
          </DetailCard>
        </div>

        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Link href="/usage/billing" className={QUIET_LINK + " min-w-[7.5rem]"}>
            All costs
          </Link>
          <Link href="/usage" className={PRIMARY_LINK + " min-w-[8.25rem]"}>
            Done
          </Link>
        </div>
      </div>
    </PageLayout>
  );
}

function Estimate({ usd, draft = false }: { usd: number; draft?: boolean }) {
  return (
    <span className="tnum whitespace-nowrap text-[17px] font-semibold text-ink sm:text-[18px]">
      <span className="text-[14px] font-normal text-ink-mute">{draft ? "draft est. " : "est. "}</span>
      {money(usd, { perMonth: true })}
    </span>
  );
}

function EnvironmentCard({ env, titled, first }: { env: EnvironmentCost; titled: boolean; first: boolean }) {
  const [where, region] = environmentCrumb(env);
  return (
    <DetailCard
      title={titled ? `${envTitle(env.name)} — monthly estimate` : "Monthly estimate"}
      subtitle={titled && !first ? `${where} / ${region}` : undefined}
      trailing={env.deployed ? <Estimate usd={env.deployedUsd} /> : <Estimate usd={0} />}
    >
      <KeyValueList aria-label={`${envTitle(env.name)} estimate`}>
        <KeyValueRow
          label="Provider"
          value={
            <span className="inline-flex flex-wrap items-center justify-end gap-2">
              {providerPhrase(env.hosting)}
              <HostingMarker hosting={env.hosting} />
            </span>
          }
        />
      </KeyValueList>

      {env.deployed ? (
        <>
          {env.lines.length > 0 && (
            <div className="mt-3">
              <p className="text-[14px] text-ink-mute">Services</p>
              <p className="mt-1.5 text-[15px] text-ink">{servicesSentence(env)}</p>
            </div>
          )}
          <div className="mt-4 border-t border-line pt-2">
            <KeyValueList aria-label="Cost per service">
              {env.lines.map((l) => (
                <KeyValueRow key={l.nodeId} label={l.label} value={<span className="tnum">{money(l.usd)}</span>} />
              ))}
              {env.sharedUsd > 0 && (
                <KeyValueRow label="Shared networking" value={<span className="tnum">{money(env.sharedUsd)}</span>} />
              )}
              {env.lines.length === 0 && env.sharedUsd <= 0 && (
                <KeyValueRow label="Nothing billable" value={<span className="tnum">{money(0)}</span>} />
              )}
            </KeyValueList>
          </div>
        </>
      ) : (
        <div className="mt-3 border-t border-line pt-4">
          <p className="text-[15px] font-medium text-ink">Nothing deployed yet</p>
          <p className="mt-1 text-[14px] text-ink-mute">
            {env.workingUsd > 0 ? (
              <>
                The draft would cost <Estimate usd={env.workingUsd} draft /> here once deployed; drafts are not counted in the
                estimate.
              </>
            ) : (
              "The draft has nothing billable yet."
            )}
          </p>
        </div>
      )}

      {(env.hosting.simulated || env.flatFallback) && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4 text-[13px] text-ink-mute">
          {env.hosting.simulated && <SimulatedChip />}
          {env.flatFallback && (
            <Chip tone="warn" title={env.basisLabel}>
              {FLAT_FALLBACK_LABEL}
            </Chip>
          )}
          {env.basisLabel && <span className="min-w-0 [overflow-wrap:anywhere]">{env.basisLabel}</span>}
        </div>
      )}
    </DetailCard>
  );
}

function DraftLine({ slug, env, compact = false }: { slug: string; env: EnvironmentCost | undefined; compact?: boolean }) {
  const count = env?.pendingChanges ?? 0;
  const sentence = draftChangesSentence(count);
  if (count <= 0) return <span className={compact ? "text-ink-mute" : "text-[14px] text-ink-mute"}>{sentence}</span>;
  return (
    <span className={compact ? "inline-flex flex-wrap justify-end gap-x-3" : "flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[14px] text-ink"}>
      <span>{sentence}</span>
      <Link href={`/p/${slug}${env ? `?env=${encodeURIComponent(env.id)}` : ""}`} className={TEXT_LINK}>
        Review on canvas
      </Link>
    </span>
  );
}
