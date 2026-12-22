"use client";
/**
 * Plan-first confirm: the dialog that fetches an ActionPlan, shows what will
 * happen and what it costs, and only then offers the button that does it.
 */
import { useEffect,useRef, useState, type ReactNode } from "react";
import { Ban } from "lucide-react";
import type { ActionPlan, ActionResult } from "@/lib/actions/core";
import { ApiError, executeAction, planAction } from "@/lib/client/api";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Chip } from "@/components/ui/chip";
import {confirmedRetryRun,retryPlanPresentation} from "@/lib/view/retry-plan-presentation";
import { expectsCreateReview,reviewedCreateInput,reviewedCreateKey } from "@/lib/view/environment-create-review";
import { CostDelta } from "@/components/ui/cost-delta";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ReviewedTargetComparison } from "@/components/screens/reviewed-target-comparison";
import { RiskBadge } from "@/components/ui/risk-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { RoleChip, roleShortfall } from "@/components/screens/role-chip";
import {
  errorText,
  useRefreshAfterAction,
  useSafeToasts,
  type Scope,
} from "@/components/screens/use-run-action";

/* ----------------------------- error surfaces ----------------------------- */

export function ErrorNote({
  error,
  className,
}: {
  error: unknown;
  className?: string;
}) {
  const { message, fix } = errorText(error);
  return (
    <Callout tone="err" className={className}>
      <p className="text-ink">{message}</p>
      {fix && <p className="mt-1 text-ink-mute">{fix}</p>}
    </Callout>
  );
}

/* ------------------------------ plan preview ------------------------------ */

/** The refusal, in the same shape everywhere: red, first, and never a warning. */
function BlockedNote({ children }: { children: ReactNode }) {
  return (
    <Callout tone="err" icon={<Ban className="mt-0.5 h-4 w-4 shrink-0 text-err" aria-hidden="true" />}>
      <p>{children}</p>
    </Callout>
  );
}

/** The plan itself, inside the confirm dialog below. Not used anywhere else. */
function PlanBody({ plan,createRecord=false,targetChange=false,localRetry=false }: { plan: ActionPlan;createRecord?:boolean;targetChange?:boolean;localRetry?:boolean }) {
  const { boot } = useShell();
  const shortfall = roleShortfall(plan.requiredRole, boot?.role);
  const receipt=createRecord ? plan.reviewedEnvironmentCreate : undefined;
  const targetReceipt=targetChange && !plan.blocked ? plan.reviewedTargetChange : undefined;
  const details=targetReceipt ? plan.details.slice(3) : plan.details;
  const detailList=<ul className="space-y-1.5 border-l border-line pl-4 text-[13px] text-ink-mute">{details.map((d,i)=><li key={i}>{d}</li>)}</ul>;
  return (
    <div className="space-y-4">
      {receipt ? <>
        <p className="text-[14px] text-ink">Creates a project record. Nothing deploys.</p>
        <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2 rounded-lg border border-line px-4 py-3 text-[13px]">
          <dt className="text-ink-mute">Target</dt><dd className="break-words font-medium text-ink">{receipt.targetLabel}</dd>
          <dt className="text-ink-mute">Region</dt><dd className="break-words text-ink">{receipt.region}</dd>
        </dl></> : targetReceipt ? <><p className="text-[14px] text-ink">{plan.summary}</p><ReviewedTargetComparison current={targetReceipt.current} proposed={targetReceipt.proposed}/></> : <p className="text-[14px] text-ink">{plan.summary}</p>}

      {/* `blocked` is the reason execute would refuse, plus the fix. It leads,
          and it is never demoted into the advisory warnings list below. */}
      {plan.blocked ? <BlockedNote>{plan.blocked}</BlockedNote> : null}
      {!plan.blocked && shortfall ? <BlockedNote>{shortfall}</BlockedNote> : null}

      <div className="flex flex-wrap items-center gap-2">
        {!createRecord && !targetChange && <RiskBadge level={plan.risk} />}
        {plan.requiredRole && ((!createRecord && !targetChange) || shortfall) && <RoleChip required={plan.requiredRole} shortfall={shortfall} />}
        {localRetry && !plan.blocked && <Chip tone="neutral">Local simulation</Chip>}
        {!createRecord && !targetChange && !localRetry && <Chip tone={plan.costDeltaUsd === 0 ? "neutral" : plan.costDeltaUsd > 0 ? "warn" : "ok"}>
          <CostDelta usd={plan.costDeltaUsd} bare /> est./mo
        </Chip>}
        {plan.requiresApproval && <Chip tone="prod">Approval required</Chip>}
      </div>

      {details.length>0 && (createRecord
        ? <details><summary className="cursor-pointer text-[13px] font-medium text-ink">Review details</summary><div className="pt-3">{detailList}</div></details>
        : detailList)}

      {plan.warnings.length > 0 && (
        <Callout tone="warn">
          <ul className="space-y-1.5">
            {plan.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </Callout>
      )}
    </div>
  );
}

export interface ActionConfirmProps {
  open: boolean;
  onClose: () => void;
  actionId: string;
  input?: unknown;
  scope?: Scope;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  /** Optional live scope/expiry guard before an explicit confirmation; never replaces server validation. */
  beforeConfirm?:()=>boolean;
  danger?: boolean;
  /** when set, the operator must type this exact string to enable confirm */
  typeToConfirm?: string;
  /** extra content between the description and the plan */
  children?: ReactNode;
  /**
   * Rendered under a refused plan (or a refused execute): the screen's own
   * one-click way out, e.g. reload the current copy / discard my edits. The
   * refusal already names the fix in prose; this makes it pressable.
   */
  blockedFix?: ReactNode;
  /**
   * Presentation only: the dialog has already refetched the shell (and the
   * project, inside one) by the time this runs. Use it to move the screen on —
   * clear a draft, select the thing that was just made — not to re-read data.
   */
  onDone?: (result: ActionResult) => void;
}

/**
 * Plan before apply: opens, fetches the ActionPlan, shows what will happen and
 * what it costs, and only then offers the button that does it.
 */
export function ActionConfirm({
  open,
  onClose,
  actionId,
  input,
  scope,
  title,
  description,
  confirmLabel,
  beforeConfirm,
  danger,
  typeToConfirm,
  children,
  blockedFix,
  onDone,
}: ActionConfirmProps) {
  const retry=actionId==="deploy.retry";
  const submitting=useRef(false);
  const retryFailure=()=>new Error("Zenith could not confirm this retry. Close the review and check the recorded attempt again.");
  const toasts = useSafeToasts();
  const refresh = useRefreshAfterAction();
  const [plan, setPlan] = useState<ActionPlan>();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");

  const inputKey = JSON.stringify(input ?? {});
  const scopeKey = JSON.stringify(scope ?? {});
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setPlan(undefined);
    setError(undefined);
    setTyped("");
    planAction(actionId, { input: JSON.parse(inputKey), scope: JSON.parse(scopeKey) })
      .then((p) => alive && setPlan(retry ? retryPlanPresentation(p,(JSON.parse(inputKey) as {expectedApprovalRequired?:unknown}).expectedApprovalRequired) : p))
      .catch((e: unknown) => alive && setError(retry ? retryFailure() : e));
    return () => {
      alive = false;
    };
  }, [open, actionId, inputKey, scopeKey, retry]);

  const needsTyping = typeToConfirm ? typed.trim() !== typeToConfirm : false;
  /** The server already knows this input would be refused. Say so, don't offer it. */
  const guardedCreate=expectsCreateReview(actionId,input);
  const guardedTarget=actionId==="env.setConnection" && !!input && typeof input==="object" && "reviewTargetChange" in input && input.reviewTargetChange===true;
  const reviewToken=plan?.reviewedTargetChange?.token;
  const targetToken=guardedTarget && typeof reviewToken==="string" && /^[a-f0-9]{64}$/.test(reviewToken) ? reviewToken : undefined;
  const blocked = plan?.blocked ?? (guardedTarget && plan && !targetToken ? "This target preview is no longer valid. Choose the target and review again." : undefined) ?? (guardedCreate && plan && !plan.reviewedEnvironmentCreate?.token ? "This preview is missing its environment details. Close it and review again." : undefined);
  const finalTitle=guardedCreate && plan?.reviewedEnvironmentCreate?.name ? `Create “${plan.reviewedEnvironmentCreate.name}”` : title;
  const refused = Boolean(blocked) || error !== undefined;

  const confirm = async () => {
    if (busy || submitting.current || !plan || blocked || needsTyping || ((guardedCreate || guardedTarget || retry) && error) || (beforeConfirm && !beforeConfirm())) return;
    submitting.current=true;
    setBusy(true);
    try {
      const idem=targetToken ? "env-target-"+targetToken : reviewedCreateKey(actionId,plan);
      const result = await executeAction(actionId, { input:targetToken && input && typeof input==="object" ? {...input,expectedTargetChangeToken:targetToken} : reviewedCreateInput(actionId,input,plan), scope,...(idem ? {idempotencyKey:idem} : {}) });
      if (beforeConfirm && !beforeConfirm()) return;
      if(retry && result.ok && !confirmedRetryRun(input,result.data)){
        setError(new Error("Zenith could not identify the new run. Check the deployment history before retrying."));
        return;
      }
      toasts.push(retry ? {kind:result.ok?"ok":"err",title:result.ok?"A new local retry was recorded.":"The retry could not be confirmed."} : {
        kind: result.ok ? "ok" : "err",
        title: result.summary,
        body: result.ok ? undefined : result.error,
      });
      if (result.ok) {
        // The thing on screen behind this dialog is now out of date. Refetch
        // before handing control back, so `onDone` is free to be about the
        // screen and never about reloading it.
        refresh();
        onDone?.(result);
        onClose();
      } else {
        setError(retry ? retryFailure() : new ApiError(result.summary, 400, result.error));
      }
    } catch (e) {
      if (beforeConfirm && !beforeConfirm()) return;
      const safeError=retry?retryFailure():e;
      setError(safeError);
      const { message, fix } = errorText(safeError);
      toasts.push({ kind: "err", title: message, body: fix });
    } finally {
      submitting.current=false;
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={finalTitle}
      description={description}
      tone={danger ? "danger" : "default"}
      width={520}
      footer={
        <>
          <Button variant="quiet" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            busy={busy}
            disabled={!plan || Boolean(blocked) || needsTyping || ((guardedCreate || guardedTarget || retry) && !!error)}
            disabledReason={
              !plan
                ? "Waiting for the plan — the preview has to load before anything runs."
                : blocked
                  ? blocked
                  : needsTyping
                    ? `Type “${typeToConfirm}” to confirm.`
                    : undefined
            }
            onClick={confirm}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {children}
        {error ? <ErrorNote error={error} /> : null}
        {!plan && !error ? (
          <div className="space-y-2">
            <Skeleton height={16} width="70%" />
            <Skeleton height={12} />
            <Skeleton height={12} width="85%" />
          </div>
        ) : null}
        {plan ? <PlanBody plan={blocked && !plan.blocked ? {...plan,blocked} : plan} createRecord={guardedCreate} targetChange={guardedTarget} localRetry={retry} /> : null}
        {refused && blockedFix ? (
          <div className="flex flex-wrap items-center gap-2">{blockedFix}</div>
        ) : null}
        {/* Typing a name to confirm something that cannot run is theatre. */}
        {typeToConfirm && plan && !blocked ? (
          <label className="block space-y-1.5">
            <span className="text-[12px] tracking-[0.02em] text-ink-mute uppercase">
              Type <span className="font-mono text-ink">{typeToConfirm}</span> to confirm
            </span>
            <Input
              mono
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={typeToConfirm}
              autoComplete="off"
            />
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}
