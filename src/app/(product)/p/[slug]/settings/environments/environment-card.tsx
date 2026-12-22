"use client";
/**
 * One environment: what is live on it, what it deploys through, its budget and
 * its deploy policy. Every control raises a `Pending` action rather than
 * running anything — the section owns the plan-first dialogs.
 */
import Link from "next/link";
import { useState } from "react";
import { workspaceAccountsHref } from "@/lib/view/cloud-return";
import { buildProjectHref } from "@/components/shell/use-project-href";
import { environmentTargetEvidence } from "@/lib/view/environment-target-evidence";
import { safeCloudLabel } from "@/lib/view/cloud-label";
import { EnvironmentTargetEvidence } from "./environment-target-evidence";
import { EnvironmentRecordedState } from "./environment-recorded-state";
import { useEnvironmentEditor } from "./use-environment-editor";
import { CircleAlert, Clock3, Copy, Pencil, Trash2 } from "lucide-react";
import type { Role } from "@/lib/actions/core";
import type { CloudConnection, Deployment, Environment } from "@/lib/domain/types";
import { canReviewSandboxPreview, MAX_PREVIEW_REVIEW_HOURS, storedPreviewReviewAt } from "@/lib/domain/preview-review";
import { PreviewLifetime } from "@/components/shell/preview-lifetime";
import { fmtUsd } from "@/lib/format";
import { SettingsDisclosure } from "@/components/ui/settings-disclosure";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ManagementModeBadge } from "@/components/deploy/management-mode-selector";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useExternalValue } from "@/components/ui/use-external-value";
import type { RevisionMeta } from "@/components/screens/project-data";
import { envTone } from "@/components/screens/shared";
import { REMOVAL_UNKNOWN, RETAIN_CLOUD_RECORDS } from "@/lib/domain/record-removal";
import { useGate } from "../access";
import type { ProviderInfo } from "../shared";
import type { Pending } from "./index";
import { CloneForm, MoveForm, RenameForm } from "./environment-forms";

const BUDGET_MIN = 1;
const BUDGET_MAX = 1_000_000;

const budgetText = (usd: number | undefined) => (usd ? String(usd) : "");

export interface EnvironmentCardProps {
  workspaceId?:string; projectId?:string; projectSlug?:string; awsOnly?:boolean;
  recordedPlacement?:import("@/lib/domain/types").RequestedDeploymentPlacement|null;
  env: Environment;
  connection: CloudConnection | undefined;
  connections: CloudConnection[];
  providerById: Map<string, ProviderInfo>;
  connectionsLoaded: boolean;
  revision: RevisionMeta | undefined;
  deployment: Deployment | undefined;
  canReviewRemoval?: boolean;
  onlyOne: boolean;
  role: Role | null | undefined;
  onPending: (p: Pending) => void;
}

export function EnvironmentCard({
  env, recordedPlacement,workspaceId, projectId, projectSlug, awsOnly=false,
  connection: suppliedConnection,
  connections,
  providerById,
  connectionsLoaded,
  revision,
  deployment,
  onlyOne,
  canReviewRemoval,
  role,
  onPending,
}: EnvironmentCardProps) {
  const roleGate = useGate();
  const safeId=(id?:string):id is string=>typeof id==='string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id);
  const exactScope=!!workspaceId && !!projectId && projectId===env.projectId;
  const requireScope=awsOnly || !!workspaceId || !!projectId;
  const gate:typeof roleGate=(granted,action)=>requireScope && !exactScope ? "This environment scope is unavailable." : roleGate(granted,action);
  const binding=connections.filter(c=>c.id===env.connectionId && (!requireScope || c.workspaceId===workspaceId));
  const connection=exactScope && binding.length===1 ? binding[0] : !requireScope && suppliedConnection?.id===env.connectionId ? suppliedConnection : undefined;
  const label=safeCloudLabel(env.name,"Environment");
  const domain=typeof env.baseDomain==='string' && env.baseDomain.length<=253 && env.baseDomain.split('.').every(part=>/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(part)) ? env.baseDomain : undefined;
  const scopeSlug=exactScope && safeId(projectSlug) && safeId(env.id) ? projectSlug : undefined;
  const targetHref=scopeSlug ? buildProjectHref(scopeSlug,"cloud-accounts",{env:env.id}) : undefined;
  const target=environmentTargetEvidence({env,workspaceId,projectId,projectSlug:scopeSlug,connections,connectionsLoaded});
  const current = env.policies.budgetUsdMonthly;
  // The budget can change under this form (another tab, the Navigator, another
  // member). Adopt the new value when the field is untouched; when it is not,
  // keep what is being typed and say what happened instead of silently losing
  // either one.
  const {
    draft: budget,
    setDraft: setBudget,
    movedUnderYou: movedWhileTyping,
    reset: takeTheirBudget,
  } = useExternalValue(current, budgetText);
  const renameGate=gate(role,"env.update"), cloneGate=gate(role,"env.clone"), moveGate=gate(role,"env.setConnection");
  const editor=useEnvironmentEditor(JSON.stringify([workspaceId,projectId,env.id,env.projectId,env.connectionId,role,awsOnly,renameGate,cloneGate,moveGate]),
    {rename:!renameGate,clone:!cloneGate,move:!moveGate&&!awsOnly});

  const parsed = budget.trim() === "" ? null : Number(budget);
  const invalid =
    parsed !== null &&
    (!Number.isFinite(parsed) || parsed < BUDGET_MIN || parsed > BUDGET_MAX);
  const unchanged = (parsed ?? null) === (current ?? null);
  const isProd = env.class === "production";

  const deleteGate = gate(role, "env.delete") ?? (canReviewRemoval === undefined ? REMOVAL_UNKNOWN :
    !canReviewRemoval ? RETAIN_CLOUD_RECORDS : onlyOne ? "Every project needs an environment. This is the only one." : undefined);
  const budgetGate = gate(role, "env.setBudget");
  const policyGate = gate(role, "env.updatePolicies");
  const lifetimeGate = gate(role, "env.setLifetime");
  const [reviewHours, setReviewHours] = useState("24");
  const eligibleForReview = canReviewSandboxPreview(env, connection);
  const savedReviewAt = storedPreviewReviewAt(env);
  const hours = Number(reviewHours);
  const invalidHours = !Number.isInteger(hours) || hours < 1 || hours > MAX_PREVIEW_REVIEW_HOURS;

  return (
    <Card
      prod={isProd}
      className="rounded-panel"
      title={
        <span className="flex flex-wrap items-center gap-2.5">
          <span className="break-words">{label}</span>
          {label.trim().toLowerCase()!==env.class ? <Chip tone={envTone(env.class)}>{env.class}</Chip> : <span className="sr-only">Environment class: {env.class}</span>}
          <ManagementModeBadge mode={env.managementMode} />
        </span>
      }
      subtitle={<span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <span>Configured base domain: <span className="select-text break-all font-mono">{domain??"Not recorded"}</span></span>
        {env.region && <span>Environment region: {safeCloudLabel(env.region,"Not recorded")}</span>}
      </span>}
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            icon={<Pencil className="h-3.5 w-3.5" />}
            disabled={!!renameGate} disabledReason={renameGate} {...editor.trigger("rename")}
          >
            Edit name or region
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<Copy className="h-3.5 w-3.5" />}
            disabled={!!cloneGate} disabledReason={cloneGate} {...editor.trigger("clone")}
          >
            Clone environment
          </Button>
          <span className="flex-1" />
          <Button
            size="sm"
            variant="ghost"
            icon={<Trash2 className="h-3.5 w-3.5" />}
            disabled={!!deleteGate}
            disabledReason={deleteGate}
            onClick={() => onPending({ kind: "delete", env })}
          >
            Delete
          </Button>
        </div>
      }
    >
      <div className="grid gap-5 sm:grid-cols-2 sm:divide-x sm:divide-line">
        <EnvironmentRecordedState recordedPlacement={recordedPlacement} workspaceId={exactScope ? workspaceId : undefined} env={env} revision={revision} deployment={deployment} projectSlug={scopeSlug} />
        <div className="min-w-0"><EnvironmentTargetEvidence model={target}>
          {awsOnly && !moveGate && targetHref && connectionsLoaded ?
            <Link href={targetHref} className="inline-flex min-h-8 items-center rounded-ctl border border-control-line px-2.5 text-xs font-medium text-ink hover:bg-inset focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">Change deploy target</Link> :
            <Button size="sm" variant="quiet" disabled={!!moveGate || !connectionsLoaded || awsOnly} disabledReason={moveGate ?? (!connectionsLoaded ? "Loading workspace accounts." : awsOnly ? "Choose an authorized environment first." : undefined)}
              {...(!awsOnly ? editor.trigger("move") : {})}>Change deploy target</Button>}
        </EnvironmentTargetEvidence></div>
      </div>

      <div className="mt-5 border-t border-line py-2">
        <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1"><h4 className="flex items-center gap-2 text-[13px] font-medium text-ink"><Clock3 size={14} aria-hidden className="text-ink-mute"/>Lifetime</h4>
        <p className="text-[12px] text-ink-mute">
          <PreviewLifetime environment={env} connection={connection} />
        </p></div>
        {eligibleForReview && (
          <div className="mt-3">
            <Field
              label="Review preview after (hours)"
              help="Optional. Expiry only flags the Sandbox preview for manual review. Nothing stops or deletes."
              error={invalidHours ? `Enter a whole number between 1 and ${MAX_PREVIEW_REVIEW_HOURS}.` : undefined}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  aria-label="Review preview after (hours)"
                  type="number"
                  min={1}
                  max={MAX_PREVIEW_REVIEW_HOURS}
                  step={1}
                  className="w-24"
                  disabled={!!lifetimeGate}
                  value={reviewHours}
                  onChange={(e) => setReviewHours(e.target.value)}
                />
                <Button
                  size="sm"
                  variant="quiet"
                  disabled={invalidHours || !!lifetimeGate}
                  disabledReason={lifetimeGate ?? (invalidHours ? "Enter a valid number of hours." : undefined)}
                  onClick={() => onPending({ kind: "lifetime", env, reviewInHours: hours, expectedReviewAt: savedReviewAt })}
                >
                  {savedReviewAt ? "Reschedule review" : "Schedule review"}
                </Button>
                {savedReviewAt && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!!lifetimeGate}
                    disabledReason={lifetimeGate}
                    onClick={() => onPending({ kind: "lifetime", env, reviewInHours: null, expectedReviewAt: savedReviewAt })}
                  >
                    Keep persistent
                  </Button>
                )}
              </div>
            </Field>
          </div>
        )}
      </div>

      <div {...editor.area("move", "Change deploy target")}>{editor.active === "move" && (
        <MoveForm
          env={env}
          connections={connections}
          providerById={providerById}
          onCancel={editor.close}
          canManageAccounts={!!exactScope && role==="admin"}
          workspaceAccountsHref={exactScope && workspaceId && projectId ? workspaceAccountsHref({workspaceId,projectId,environmentId:env.id}) : undefined}
          onSubmit={c=>onPending({kind:"move",env,connection:c})}
        />
      )}</div>

      <div {...editor.area("rename", "Edit name or region")}>{editor.active === "rename" && (
        <RenameForm
          env={env}
          provider={connection ? providerById.get(connection.provider) : undefined}
          onCancel={editor.close}
          onSubmit={(input) => {
            editor.close();
            onPending({ kind: "update", env, input });
          }}
        />
      )}</div>

      <div {...editor.area("clone", "Clone environment")}>{editor.active === "clone" && (
        <CloneForm
          env={env}
          onCancel={editor.close}
          onSubmit={(name) => {
            editor.close();
            onPending({ kind: "clone", env, name });
          }}
        />
      )}</div>

      {env.policies.allowStatefulDeletion && <p className="mb-2 flex items-center gap-2 text-xs text-warn"><CircleAlert size={14} aria-hidden/>Stateful deletion is allowed. Rollback does not restore data.</p>}
      <SettingsDisclosure title="Budget & safeguards" value={`${current ? `Plan alert at ${fmtUsd(current)}/mo` : "No plan spend alert"} · ${env.policies.approvalRequired ? "Environment approval on" : "No extra environment approval"}`}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 sm:grid-cols-2">
        <Field
          label="Monthly plan alert"
          help={`Warns before deploy if the plan estimate exceeds this amount. Not a spending cap. $${BUDGET_MIN} to $${BUDGET_MAX.toLocaleString("en-US")}.`}
          error={
            invalid
              ? `Enter $${BUDGET_MIN} to $${BUDGET_MAX.toLocaleString("en-US")}, or leave blank to remove the alert.`
              : undefined
          }
        >
          <div className="flex min-w-0 flex-wrap gap-2">
            <Input
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              placeholder="No alert"
              inputMode="decimal"
              prefix="$"
              suffix="/mo"
              mono
            />
            <Button
              variant="quiet"
              disabled={invalid || unchanged || !!budgetGate}
              disabledReason={
                budgetGate ??
                (invalid
                  ? `Enter a number between $${BUDGET_MIN} and $${BUDGET_MAX.toLocaleString("en-US")}, or leave it blank.`
                  : "This alert is unchanged.")
              }
              onClick={() => onPending({ kind: "budget", env, value: parsed })}
            >
              {parsed === null ? "Remove" : "Set"}
            </Button>
          </div>
          {movedWhileTyping && (
            <p className="mt-1.5 text-[12px] text-warn">
              The saved alert changed to {current ? fmtUsd(current) : "no alert"}{" "}
              while you were typing. Your text was kept.{" "}
              <button
                type="button"
                className="underline underline-offset-2 hover:text-ink"
                onClick={takeTheirBudget}
              >
                Use {current ? fmtUsd(current) : "no alert"}
              </button>
            </p>
          )}
        </Field>

        <div>
          <p className="text-[13px] font-medium text-ink-mute">Deploy policy</p>

          <div className="mt-2.5 flex items-start gap-3">
            <Switch
              checked={env.policies.approvalRequired}
              disabled={!!policyGate}
              disabledReason={policyGate}
              onChange={(value) => onPending({ kind: "approval", env, value })}
              label={`Require approval before deploying to ${env.name}`}
            />
            <div className="min-w-0">
              <p className="text-[13px] text-ink">Environment approval</p>
              <p className="mt-0.5 text-[12.5px] text-ink-mute">
                {env.policies.approvalRequired
                  ? "A person must approve deployments to this environment."
                  : "No extra approval here. Other release checks still apply."}
              </p>
            </div>
          </div>

          <div className="mt-4 flex items-start gap-3">
            <Switch
              checked={env.policies.allowStatefulDeletion}
              disabled={!!policyGate}
              disabledReason={policyGate}
              onChange={(value) => onPending({ kind: "stateful", env, value })}
              label={`Allow deleting databases and other stateful resources in ${env.name}`}
            />
            <div className="min-w-0">
              <p className="text-[13px] text-ink">
                Stateful deletion{" "}
                {env.policies.allowStatefulDeletion && (
                  <Chip tone="warn" className="ml-1">
                    allowed
                  </Chip>
                )}
              </p>
              <p className="mt-0.5 text-[12.5px] text-ink-mute">
                {env.policies.allowStatefulDeletion
                  ? "This policy permits removal of databases, caches, queues and buckets. Rollback cannot recover their data."
                  : "Plans that remove a database, cache, queue or bucket here are blocked."}
              </p>
            </div>
          </div>
        </div>
      </div>
      </SettingsDisclosure>
    </Card>
  );
}
