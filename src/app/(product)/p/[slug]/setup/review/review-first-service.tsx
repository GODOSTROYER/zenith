"use client";
/**
 * 04b Review first service — "Review changes".
 *
 * Everything on the card comes from the project payload: the changeset the
 * server priced for the selected environment (`changesets[envId]`), the
 * working manifest, the environment, and bootstrap connections/providers.
 * The primary runs the real `deploy.apply`; whether it may run at all is the
 * server's `deploy.plan` (blocked / requiresApproval / requiredRole).
 * Production keeps its typed confirmation and approval path (D9), inline.
 */
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Play } from "lucide-react";
import { DetailCard } from "@/components/flow/detail-card";
import { FlowActions, FocusedFlow } from "@/components/flow/focused-flow";
import { GimbalMark, ServiceMark } from "@/components/marks";
import { useSelectedEnv } from "@/components/screens/project-data";
import { errorText, useRefreshAfterAction } from "@/components/screens/use-run-action";
import { useProjectHref } from "@/components/shell/use-project-href";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Chip } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { Skeleton } from "@/components/ui/skeleton";
import { useToasts } from "@/components/ui/toast";
import type { ActionPlan } from "@/lib/actions/core";
import { planAction } from "@/lib/client/api";
import { runInline, shortHash } from "@/lib/client/setup-first-service";
import { v1View } from "@/lib/resources/upgrade";
import { money } from "@/lib/view/cost";
import { serviceKindOf } from "@/lib/view/service-kind";
import { deployControl, reviewCardModel } from "@/lib/view/setup-first-service";
import { LinkButton } from "../_parts/link-button";

/** How long a just-added node may be missing from the payload before "nothing to deploy" is the truth. */
const ADDED_GRACE_MS = 8000;

export function ReviewFirstService() {
  const { data, env, projectId } = useSelectedEnv();
  const { boot } = useShell();
  const href = useProjectHref();
  const router = useRouter();
  const params = useSearchParams();
  const refresh = useRefreshAfterAction();
  const toasts = useToasts();
  const added = params.get("added");

  const changeset = env ? data.changesets[env.id] : undefined;
  const working = useMemo(() => v1View(data.project.workingManifest), [data.project.workingManifest]);
  const model = useMemo(
    () =>
      env
        ? reviewCardModel({
            working,
            env,
            changeset,
            revisions: data.revisions,
            connections: boot?.connections,
            providers: boot?.providers,
          })
        : undefined,
    [env, working, changeset, data.revisions, boot?.connections, boot?.providers]
  );

  // 04 navigates here right after its edit; the payload can be one poll behind.
  const [graceOver, setGraceOver] = useState(!added);
  useEffect(() => {
    if (!added) return;
    const t = window.setTimeout(() => setGraceOver(true), ADDED_GRACE_MS);
    return () => window.clearTimeout(t);
  }, [added]);
  const waitingForAdded =
    Boolean(added) && !graceOver && !changeset?.items.some((i) => i.nodeId === added);

  // The server's verdict for this exact changeset.
  const changesetKey = JSON.stringify(changeset ?? null);
  const [plan, setPlan] = useState<ActionPlan>();
  const [planError, setPlanError] = useState<string>();
  useEffect(() => {
    if (!env) return;
    let alive = true;
    setPlan(undefined);
    setPlanError(undefined);
    planAction("deploy.plan", { scope: { projectId, environmentId: env.id } })
      .then((p) => alive && setPlan(p))
      .catch((e: unknown) => {
        if (!alive) return;
        const { message, fix } = errorText(e);
        setPlanError(`${message}${fix ? ` ${fix}` : ""}`);
      });
    return () => {
      alive = false;
    };
  }, [projectId, env, changesetKey]);

  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<{ message: string; fix?: string }>();

  const topActions = (
    <>
      <LinkButton
        href={href("simulate", { subject: "first-deploy" })}
        variant="quiet"
        icon={<Play aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />}
      >
        <span>
          Simulate<span className="hidden sm:inline"> changes</span>
        </span>
      </LinkButton>
      <LinkButton
        href={href("", { panel: "gimbal", context: "setup-review" })}
        variant="ghost"
        icon={<GimbalMark size={22} />}
      >
        Explain
      </LinkButton>
    </>
  );
  const back = { href: "/overview", label: "Projects" };

  if (!env || !model)
    return (
      <FocusedFlow ground="dots" back={back} title="Review changes" subtitle="This project has no environment yet.">
        <EmptyState
          title="Nothing to deploy to"
          body="Add an environment in project settings, then come back to review the draft."
          action={<LinkButton href={href("settings")}>Open project settings</LinkButton>}
        />
      </FocusedFlow>
    );

  if (waitingForAdded)
    return (
      <FocusedFlow ground="dots" back={back} topActions={topActions} title="Review changes" subtitle={model.subtitle}>
        <div role="status" aria-label="Loading the draft" className="space-y-4 rounded-card border border-line bg-bg2 p-7">
          <Skeleton height={24} width="55%" />
          <Skeleton height={14} />
          <Skeleton height={14} width="80%" />
          <Skeleton height={14} width="65%" />
        </div>
      </FocusedFlow>
    );

  if (model.empty || !model.lead)
    return (
      <FocusedFlow ground="dots" back={back} topActions={topActions} title="Review changes" subtitle={model.subtitle}>
        <div className="rounded-card border border-line bg-bg2">
          <EmptyState
            title="Nothing to deploy"
            body={
              model.firstDeployment
                ? `The draft is empty. Add a service or a database, then review it here before it goes to ${env.name}.`
                : `The draft matches what ${env.name} runs. Change something on the canvas, or add a service.`
            }
            action={<LinkButton href={href("setup")}>Add a service</LinkButton>}
            secondaryAction={
              <LinkButton href={href("")} variant="link">
                Open the canvas
              </LinkButton>
            }
          />
        </div>
      </FocusedFlow>
    );

  const lead = model.lead;
  const control = deployControl({
    plan,
    planError,
    role: boot?.role,
    env,
    typed,
    empty: model.empty,
  });

  const deploy = async () => {
    if (busy || control.disabled) return;
    setBusy(true);
    setFailure(undefined);
    const outcome = await runInline<{ deploymentId?: string }>("deploy.apply", {
      scope: { projectId, environmentId: env.id },
      // Two clicks on the same changeset are the same deployment; `attempt`
      // only moves after a visible failure, so a retry is a real retry.
      idempotencyKey: `setup-deploy-${env.id}-${shortHash(changesetKey)}-${attempt}`,
    });
    if (!outcome.ok) {
      setFailure(outcome);
      setAttempt((n) => n + 1);
      setBusy(false);
      return;
    }
    toasts.push({ kind: "ok", title: outcome.summary });
    refresh();
    if (outcome.data.deploymentId) router.push(href(`setup/deploy/${outcome.data.deploymentId}`));
    else router.push(href("deploys"));
  };

  const est = <span className="ml-1 text-[12px] font-normal text-ink-faint">est.</span>;

  return (
    <FocusedFlow
      ground="dots"
      back={back}
      topActions={topActions}
      title="Review changes"
      subtitle={model.subtitle}
      footer={
        <div className="space-y-3">
          <FlowActions
            secondary={
              <LinkButton href={href("")} tour="edit-draft" className="w-full">
                Edit draft
              </LinkButton>
            }
            primary={
              <Button
                variant="primary"
                size="md"
                busy={busy}
                disabled={control.disabled}
                disabledReason={control.disabledReason}
                data-tour="deploy-service"
                onClick={deploy}
              >
                {control.label}
              </Button>
            }
          />
          {control.disabled && control.disabledReason && !control.awaitingTyping && (
            <p className="text-center text-[13px] text-ink-mute">{control.disabledReason}</p>
          )}
        </div>
      }
    >
      <DetailCard
        icon={<ServiceMark kind={lead.mark} size={26} />}
        title={lead.name}
        subtitle={lead.op === "create" ? lead.kindLabel : `${lead.title} · ${lead.kindLabel}`}
        trailing={
          <span className="text-signal-text">
            {money(lead.costDeltaUsd, { perMonth: true, sign: true })}
            {est}
          </span>
        }
        footer={
          <div className="flex justify-center">
            <LinkButton href={href("plan")} tour="view-plan" variant="link" arrow>
              View infrastructure plan
            </LinkButton>
          </div>
        }
      >
        <KeyValueList>
          <KeyValueRow label="Project" value={data.project.name} />
          <KeyValueRow label="Source" value={lead.source} />
          <KeyValueRow
            label="Hosting"
            value={
              <span className="flex min-w-0 items-center gap-4">
                <span className="truncate text-[14px] font-medium text-ink">{model.hosting?.label ?? "Not connected"}</span>
                {model.hosting?.availability === "preview" && <Chip tone="info">Preview</Chip>}
                <LinkButton href={href("cloud-accounts")} variant="link">
                  Change
                </LinkButton>
              </span>
            }
          />
          <KeyValueRow label="Region" value={model.region ?? "Not set"} />
        </KeyValueList>

        {model.others.length > 0 && (
          <section aria-labelledby="also-in-deploy" className="mt-3 border-t border-line pt-3">
            <h3 id="also-in-deploy" className="mb-1 text-[13px] font-medium text-ink-mute">
              Also in this deployment ({model.others.length})
            </h3>
            <ul className="max-h-60 overflow-y-auto [scrollbar-width:thin]">
              {model.others.map((g) => (
                <li key={g.key} className="flex min-h-9 items-center gap-3 py-1">
                  <ServiceMark kind={serviceKindOf(working, g.nodeId).mark} size={18} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] text-ink">{g.title}</span>
                    {g.subtitle && <span className="block truncate text-[12.5px] text-ink-mute">{g.subtitle}</span>}
                  </span>
                  <span className="shrink-0 font-mono text-[12.5px] text-ink-mute">
                    {money(g.costDeltaUsd, { perMonth: true, sign: true })}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div data-tour="review-estimate" className="mt-3 border-t border-line pt-3">
          <KeyValueList>
            <KeyValueRow label="Current estimate" value={<span className="text-[14px] font-medium text-ink">{money(model.currentUsd, { perMonth: true })}{est}</span>} />
            <KeyValueRow label="After deployment" value={<span className="text-[14px] font-medium text-ink">{money(model.afterUsd, { perMonth: true })}{est}</span>} />
          </KeyValueList>
          {model.simulated && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Chip tone="neutral">Simulated · not billed</Chip>
            </div>
          )}
          {model.costLabel && <p className="mt-2 text-[12px] leading-[17px] text-ink-faint">{model.costLabel}</p>}
        </div>
      </DetailCard>

      {(control.approvalNote || control.needsTyping || failure) && (
        <div className="mt-4 space-y-3">
          {control.approvalNote && (
            <Callout tone="info" compact>
              {control.approvalNote}
            </Callout>
          )}
          {control.needsTyping && !plan?.blocked && (
            <Field label={`Type “${env.name}” to confirm`} help="This changes production.">
              <Input
                mono
                value={typed}
                placeholder={env.name}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setTyped(e.target.value)}
              />
            </Field>
          )}
          {failure && (
            <Callout tone="err" compact>
              <p className="text-ink">{failure.message}</p>
              {failure.fix && <p className="mt-1 text-ink-mute">{failure.fix}</p>}
            </Callout>
          )}
        </div>
      )}
    </FocusedFlow>
  );
}
