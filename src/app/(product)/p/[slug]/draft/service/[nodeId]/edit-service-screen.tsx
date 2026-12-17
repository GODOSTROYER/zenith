"use client";
/**
 * 48 Release draft, state 2 — `/p/[slug]/draft/service/[nodeId]?env=`.
 *
 * Real: the node (working manifest), its draft op for this environment, the
 * project estimate, and both writes that exist — the size change
 * (`system.updateService` / `system.updateResource`) and removing a node that
 * is new everywhere (`system.removeService` / `system.removeResource`), each
 * plan-first through `ActionConfirm`.
 * Option prices and a one-node draft revert use the selected environment.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Cpu, PackageX, Trash2, Undo2 } from "lucide-react";
import { DetailCard } from "@/components/flow/detail-card";
import { PageLayout } from "@/components/flow/page-layout";
import { ServiceMark } from "@/components/marks/service-mark";
import { ActionConfirm } from "@/components/screens/action-confirm";
import { useSizePrices } from "@/lib/client/planning-estimates";
import { PageHeader } from "@/components/screens/page-header";
import { useProjectHref } from "@/components/shell/use-project-href";
import { Button } from "@/components/ui/button";
import { ChoiceCard, ChoiceGroup } from "@/components/ui/choice-card";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionHeader } from "@/components/ui/section-header";
import { Skeleton } from "@/components/ui/skeleton";
import type { ServiceSize } from "@/lib/domain/types";
import { money } from "@/lib/view/cost";
import { serviceKindOf } from "@/lib/view/service-kind";
import {
  OP_LABEL,
  SIZE_TIERS,
  changeCountLabel,
  draftRows,
  findNode,
  nodeOp,
  nodeSubtitle,
  removeModeFor,
  sizeApplies,
  sizeLabel,
  sizeSpec,
  sizeUpdateAction,
} from "@/lib/view/plan-release-draft";
import { LinkButton } from "../../draft-parts";
import { useReleaseDraft } from "../../use-release-draft";

export function EditServiceScreen({ nodeId }: { nodeId: string }) {
  const draft = useReleaseDraft();
  const href = useProjectHref();
  const router = useRouter();
  const { env, changeset, working, editShortfall, projectId, data } = draft;
  const canEdit = !editShortfall;

  const found = findNode(working, nodeId);
  const applies = found ? sizeApplies(found) : null;
  const sizeable = Boolean(found && applies?.applies);
  const currentSize = found?.node.size ?? "small";
  const [picked, setPicked] = useState<ServiceSize | null>(null);
  const selected = picked ?? currentSize;
  const [confirm, setConfirm] = useState<"save" | "remove" | null>(null);
  const [revertIntent, setRevertIntent] = useState<{projectId:string;environmentId:string;expectedRevisionId:string;expectedHash:string;nodeId:string}>();
  const requestRevert = () => {
    if (!env?.deployedRevisionId) return;
    setRevertIntent({ projectId, environmentId:env.id, expectedRevisionId:env.deployedRevisionId, expectedHash:data.manifestHash, nodeId });
  };

  const prices = useSizePrices(env?.id, data.manifestHash, sizeable ? nodeId : undefined);
  const revert = revertIntent && (
    <ActionConfirm open onClose={() => setRevertIntent(undefined)} actionId="project.editReviewedDraft"
      input={{operation:"revert-node",...revertIntent}}
      scope={{projectId:revertIntent.projectId,environmentId:revertIntent.environmentId}} title="Undo changes to this node?"
      description="Restores the node and its connections from the selected deployed revision into the project-wide draft. Nothing is deployed."
      confirmLabel="Restore in draft" onDone={() => router.push(href("draft"))} />
  );

  const backHref = href("draft");
  const deletedItem = changeset?.items.find(
    (i) => i.nodeId === nodeId && i.op === "delete" && (i.nodeType === "service" || i.nodeType === "resource")
  );
  const op = nodeOp(nodeId, changeset);
  const removeMode = removeModeFor(nodeId, found?.type ?? (deletedItem ? (deletedItem.nodeType as "service" | "resource") : null), op, data.changesets);
  const countLabel = changeset ? changeCountLabel(draftRows(changeset, working).length) : undefined;

  const header = (
    <PageHeader
      back={{ href: backHref, label: "Release draft" }}
      secondaryActions={countLabel ? <span className="text-[14px] text-ink-mute">{countLabel}</span> : undefined}
      title="Edit service"
    />
  );

  /* -------------------------- removed or unknown -------------------------- */

  if (!found) {
    return (
      <PageLayout width="narrow">
        {header}
        {deletedItem ? (
          <DetailCard
            icon={<ServiceTile kind="unknown" />}
            title={deletedItem.nodeName}
            subtitle={`${OP_LABEL.delete} in this draft`}
          >
            <p className="text-[14px] leading-6 text-ink-mute">{deletedItem.explanation}</p>
            {canEdit && (
              <div className="mt-5">
                <Button
                  icon={<Undo2 aria-hidden="true" className="h-4 w-4" />}
                  disabled={!env?.deployedRevisionId}
                  onClick={requestRevert}
                >
                  Keep {deletedItem.nodeName}
                </Button>
              </div>
            )}
          </DetailCard>
        ) : (
          <EmptyState
            icon={<PackageX aria-hidden="true" className="h-5 w-5" />}
            title="This service isn't in the draft"
            body="It may have been removed or renamed since this link was made."
            action={<LinkButton href={backHref}>Back to Release draft</LinkButton>}
          />
        )}
        {revert}
      </PageLayout>
    );
  }

  /* --------------------------------- edit --------------------------------- */

  const kind = serviceKindOf(working, nodeId);
  const priceFor = (size: ServiceSize) => prices.data?.find((p) => p.size === size)?.monthlyUsd;
  const projected = changeset?.projectedMonthlyUsd;
  const after = prices.data?.find((p) => p.size === selected)?.totalMonthlyUsd;
  const changed = selected !== currentSize;
  const save = sizeUpdateAction(found.type, nodeId, selected, projectId);
  const multiEnv = data.environments.length > 1;

  return (
    <PageLayout width="narrow">
      {header}
      <DetailCard icon={<ServiceTile kind={kind.mark} />} title={found.node.name} subtitle={nodeSubtitle(working, found)}>
        {sizeable ? (
          <section aria-labelledby="size-title">
            <SectionHeader
              id="size-title"
              title="Service size"
              icon={<Cpu strokeWidth={1.75} />}
              action={<span className="text-xs text-ink-mute" title={prices.data?.[0]?.label}>{prices.data?.[0]?.simulated ? "Simulated, not billed" : "List-price estimate"}</span>}
              className="mb-4"
            />
            <ChoiceGroup
              labelledBy="size-title"
              value={selected}
              onChange={(v) => setPicked(v as ServiceSize)}
              layout="list"
              disabled={!canEdit}
            >
              {SIZE_TIERS.map((size) => {
                const price = priceFor(size);
                return (
                  <ChoiceCard
                    key={size}
                    value={size}
                    title={sizeLabel(size)}
                    badge={size === currentSize ? "Current" : undefined}
                    description={sizeSpec(size)}
                    disabledReason={editShortfall}
                    trailing={
                      prices.loading && price === undefined ? (
                        <Skeleton width={72} height={14} />
                      ) : (
                        <span className="font-mono">{price === undefined ? "—" : `${money(price, { perMonth: true })} est.`}</span>
                      )
                    }
                  />
                );
              })}
            </ChoiceGroup>
          </section>
        ) : (
          <p className="text-[14px] leading-6 text-ink-mute">{applies && !applies.applies ? applies.reason : null}</p>
        )}

        {projected !== undefined && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line pt-4">
            <span className="text-[14px] text-ink-mute">Estimated monthly cost</span>
            <span className="flex items-center gap-2 font-mono text-[14px]">
              <span className="text-ink-mute">{money(projected, { perMonth: true })}</span>
              <span aria-hidden="true" className="text-ink-mute">→</span>
              <span className="sr-only">to</span>
              <span className="font-semibold text-ink">{money(after ?? NaN, { perMonth: true })}</span>
              <span className="font-sans text-[12.5px] text-ink-mute">est.</span>
            </span>
          </div>
        )}
      </DetailCard>

      {multiEnv && sizeable && canEdit && (
        <p className="mt-3 text-[12.5px] leading-5 text-ink-mute">
          The draft is shared by every environment — a saved change shows up in each one&apos;s pending changes.
        </p>
      )}

      {!canEdit && (
        <p className="mt-4 text-[13px] leading-5 text-ink-mute">View only. {editShortfall}</p>
      )}

      {sizeable && canEdit && (
        <div className="mt-5 flex flex-wrap justify-end gap-3">
          <LinkButton href={backHref}>Cancel</LinkButton>
          <Button
            variant="primary"
            disabled={!changed}
            disabledReason="Pick a different size to save a change."
            onClick={() => setConfirm("save")}
          >
            Save changes
          </Button>
        </div>
      )}

      {canEdit && removeMode.kind === "remove" && (
        <Button
          variant="ghost"
          className="mt-6 !px-0 text-err enabled:hover:bg-transparent enabled:hover:text-err enabled:hover:underline"
          icon={<Trash2 aria-hidden="true" className="h-4 w-4" />}
          onClick={() => setConfirm("remove")}
        >
          Remove from draft
        </Button>
      )}
      {canEdit && removeMode.kind === "revert" && (
        <Button
          variant="ghost"
          className="mt-6 !px-0 text-err enabled:hover:bg-transparent enabled:hover:text-err enabled:hover:underline"
          icon={<Undo2 aria-hidden="true" className="h-4 w-4" />}
          disabled={!env?.deployedRevisionId || op === "create"}
          disabledReason={op === "create" ? "This node is active in another environment. Review its dependencies before removing it from the shared draft." : undefined}
          onClick={requestRevert}
        >
          {op === "create" ? "Remove from draft" : "Undo draft changes"}
        </Button>
      )}
      {op === null && (
        <p className="mt-6 text-[13px] text-ink-mute">
          No pending changes to {found.node.name} for {env?.name ?? "this environment"}.
        </p>
      )}

      {revert}
      <ActionConfirm
        open={confirm === "save"}
        onClose={() => setConfirm(null)}
        actionId={save.actionId}
        input={save.input}
        scope={{ projectId }}
        title={`Change ${found.node.name} to ${sizeLabel(selected)}`}
        description="This edits your draft. Nothing changes in a running environment until you deploy."
        confirmLabel="Save changes"
        onDone={() => router.push(backHref)}
      />
      {removeMode.kind === "remove" && (
        <ActionConfirm
          open={confirm === "remove"}
          onClose={() => setConfirm(null)}
          actionId={removeMode.actionId}
          input={{ projectId, ...removeMode.input }}
          scope={{ projectId }}
          title={`Remove ${found.node.name} from the draft`}
          description="No environment runs it yet, so this only takes it out of your draft."
          confirmLabel="Remove from draft"
          danger
          onDone={() => router.push(backHref)}
        />
      )}
    </PageLayout>
  );
}

function ServiceTile({ kind }: { kind: Parameters<typeof ServiceMark>[0]["kind"] }) {
  return (
    <span className="inline-flex h-10 w-10 items-center justify-center rounded-card border border-line bg-bg2">
      <ServiceMark kind={kind} size={22} />
    </span>
  );
}
