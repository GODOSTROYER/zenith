"use client";
/**
 * 48 Release draft, state 1 — `/p/[slug]/draft?env=`.
 *
 * Everything here is real: the per-environment changeset (rows, estimate,
 * provenance), the working manifest's bindings (connections), and the live
 * revision. No stubs on this screen.
 */
import Link from "next/link";
import { CheckCircle2, CircleDashed, FileDiff, Plus, Wallet } from "lucide-react";
import { useProjectHref } from "@/components/shell/use-project-href";
import { PageLayout, TwoColumn } from "@/components/flow/page-layout";
import { DetailCard } from "@/components/flow/detail-card";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { PageHeader } from "@/components/screens/page-header";
import { SimulatedChip } from "@/components/screens/badges";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Chip } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { EstimateBlock } from "@/components/ui/estimate-block";
import { SectionHeader } from "@/components/ui/section-header";
import {
  changeCountLabel,
  draftConnections,
  draftEstimate,
  draftRows,
  draftServiceView,
} from "@/lib/view/plan-release-draft";
import { ConnectionRow, EnvPill, LinkButton, PendingRow } from "./draft-parts";
import { useReleaseDraft } from "./use-release-draft";

export function DraftScreen() {
  const draft = useReleaseDraft();
  const href = useProjectHref();
  const { env, changeset, working, live, editShortfall } = draft;
  const canEdit = !editShortfall;

  const addService = canEdit ? (
    <LinkButton href={href("", { panel: "add-service" })} icon={<Plus aria-hidden="true" className="h-4 w-4" />}>
      Add service
    </LinkButton>
  ) : (
    <Chip tone="neutral" title={editShortfall}>
      View only
    </Chip>
  );

  const header = (
    <PageHeader
      back={{ href: href(""), label: "Canvas" }}
      secondaryActions={env ? <EnvPill env={env} /> : undefined}
      title="Release draft"
      meta="These changes stay in your draft until you deploy."
      actions={addService}
    />
  );

  if (!env || !changeset) {
    return (
      <PageLayout width="document">
        {header}
        <Callout tone="err">
          <p className="text-ink">
            {env
              ? `The pending changes for ${env.name} couldn't be worked out.`
              : "This project has no environment to compare the draft with."}
          </p>
          <p className="mt-1 text-ink-mute">
            {env ? "Reload to try again." : "Create an environment from the canvas, then come back."}
          </p>
          {env && (
            <Button size="sm" className="mt-3" onClick={draft.refresh}>
              Reload
            </Button>
          )}
        </Callout>
      </PageLayout>
    );
  }

  const rows = draftRows(changeset, working);
  const estimate = draftEstimate(changeset);
  const connections = draftConnections(working, changeset, live.deployed);
  const hasChanges = rows.length > 0;

  const main = (
    <section aria-labelledby="pending-title">
      <SectionHeader
        id="pending-title"
        as="h2"
        title="Pending changes"
        action={<span className="text-[13.5px] text-ink-mute">{changeCountLabel(rows.length)}</span>}
        className="border-b border-line pb-3"
      />
      {hasChanges ? (
        <ul>
          {rows.map((row) => (
            <PendingRow key={row.key} row={row} href={row.editable ? href(draftServiceView(row.nodeId)) : undefined} />
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={<FileDiff aria-hidden="true" className="h-5 w-5" />}
          title="No changes in this draft"
          body={`Your draft matches what ${env.name} runs. Add or change a service on the canvas and it shows up here.`}
          action={canEdit ? addService : undefined}
          className="border-b border-line"
        />
      )}
    </section>
  );

  const aside = (
    <div className="flex flex-col gap-10">
      <DetailCard
        icon={<Wallet aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={1.75} />}
        title="Monthly estimate"
        trailing={estimate.simulated ? <SimulatedChip title="Sandbox runs nothing billable — prices are the cloud equivalent." /> : undefined}
        divided={false}
      >
        <EstimateBlock
          currentLabel="Live project"
          current={estimate.live}
          afterLabel="After deployment"
          after={estimate.after}
          changeLabel="Draft changes"
          change={estimate.change}
          changeTone={estimate.changeTone}
          note={<>est. · {estimate.note}</>}
        />
        <div className="mt-5 flex flex-col items-center gap-3">
          {hasChanges ? (
            <LinkButton href={href("draft/readiness")} variant="primary" size="lg" block>
              Review changes
            </LinkButton>
          ) : (
            <Button
              variant="primary"
              size="lg"
              block
              disabled
              disabledReason={`Nothing to review — the draft matches what ${env.name} runs.`}
            >
              Review changes
            </Button>
          )}
          <p className="inline-flex items-center gap-1.5 text-[13.5px] text-ink-mute">
            {live.deployed ? (
              <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-ok" />
            ) : (
              <CircleDashed aria-hidden="true" className="h-4 w-4" />
            )}
            {live.label}
          </p>
        </div>
      </DetailCard>

      <section aria-labelledby="connections-title">
        <SectionHeader
          id="connections-title"
          as="h2"
          title="Connections"
          action={
            <Link
              href={href("", { panel: "gimbal" })}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-ctl px-1.5 text-[14px] font-medium text-ink hover:bg-inset"
            >
              <GimbalMark size={18} />
              Gimbal
            </Link>
          }
          className="border-b border-line pb-3"
        />
        {connections.length > 0 ? (
          <>
            <ul>
              {connections.map((c) => (
                <ConnectionRow key={c.id} connection={c} href={href("", { panel: "connection", binding: c.id })} />
              ))}
            </ul>
            <p className="mt-3 text-[12.5px] leading-5 text-ink-mute">
              Connected means the live revision includes it; new ones stay in draft until you deploy.
            </p>
          </>
        ) : (
          <p className="py-4 text-[14px] text-ink-mute">No connections in this draft yet.</p>
        )}
      </section>
    </div>
  );

  return (
    <PageLayout width="document">
      {header}
      <TwoColumn main={main} aside={aside} asideLabel="Monthly estimate and connections" />
    </PageLayout>
  );
}
