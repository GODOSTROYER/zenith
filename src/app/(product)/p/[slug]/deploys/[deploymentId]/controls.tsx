"use client";
/**
 * The deployment page's actions, each a control plus its confirm:
 *
 * - `CancelControl` — real `deploy.cancel` through `ActionConfirm`;
 * - `RollbackControl` — real `deploy.rollback { environmentId, toRevisionId }`
 *   through `ActionConfirm`, then the new deployment's page;
 * - `RetryControl` — plan and rerun the exact revision on eligible local Sandbox environments.
 *
 * Gating is passed in (`gate`) so a test can render each without the shell;
 * `useGate` is how the page computes it from the action registry.
 */
import { useId,useLayoutEffect,useRef,useState, type ReactNode } from "react";
import type {RetryEligibilityRead} from "@/lib/client/retry-eligibility";
import {recoveryRetryCopy} from "@/lib/view/deployment-recovery-copy";
import {reviewRecordId} from "@/lib/view/overview-record-scope";
import {RETRY_EVIDENCE_MS} from "@/lib/view/retry-eligibility";
import { useRouter } from "next/navigation";
import { History, RotateCcw, X } from "lucide-react";
import { Button, type ButtonVariant } from "@/components/ui/button";
import { ActionConfirm } from "@/components/screens/action-confirm";
import { useShell } from "@/components/shell/shell-context";
import { useRequiredRole } from "@/components/deploy/caller-role";
import { useProjectHref } from "@/components/shell/use-project-href";
import { gateControl, type ControlGate } from "@/lib/view/deploys-run";
import { cx } from "@/lib/format";

/** Role gate for an action, from the registry the shell carries (fallback for the first paint). */
export function useGate(actionId: string, fallback: "viewer" | "editor" | "admin", what: string): ControlGate {
  const { boot } = useShell();
  const need = useRequiredRole(actionId, fallback);
  return gateControl(boot?.role, need, what);
}

export interface CancelControlProps {
  deploymentId: string;
  environmentId: string;
  projectId?: string;
  gate: ControlGate;
  /** "Cancel deployment" | "Cancel restore" */
  label: string;
  variant?: ButtonVariant;
  icon?: ReactNode;
  block?: boolean;
  className?: string;
  onDone: () => void;
}

export function CancelControl({ deploymentId, environmentId, projectId, gate, label, variant = "ghost", icon, block, className, onDone }: CancelControlProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant={variant}
        icon={icon}
        block={block}
        disabled={!gate.allowed}
        disabledReason={gate.reason}
        onClick={() => setOpen(true)}
        className={cx(variant === "ghost" && "!px-2 text-ink", className)}
      >
        {label}
      </Button>
      <ActionConfirm
        open={open}
        onClose={() => setOpen(false)}
        actionId="deploy.cancel"
        input={{ deploymentId }}
        scope={{ projectId, environmentId }}
        title={label === "Cancel restore" ? "Cancel this restore" : "Cancel this deployment"}
        description="Completed steps may already have changed resources. Check the run log after cancellation."
        confirmLabel={label}
        danger
        onDone={onDone}
      />
    </>
  );
}

export const CancelRestoreIcon = <X aria-hidden="true" className="h-4 w-4" />;

export interface RollbackControlProps {
  environmentId: string;
  projectId?: string;
  envName: string;
  isProd: boolean;
  /** the revision to return to (`Deployment.previousRevisionId`) */
  toRevisionId: string | undefined;
  toNumber: number | undefined;
  gate: ControlGate;
  /** why rolling back does not apply here (no earlier revision, no longer live) */
  unavailable?: string;
  className?: string;
}

export function RollbackControl({ environmentId, projectId, envName, isProd, toRevisionId, toNumber, gate, unavailable, className }: RollbackControlProps) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const href = useProjectHref();
  const blocked = unavailable ?? (toRevisionId ? undefined : `This was the first deployment to ${envName}, so there is no earlier revision to return to.`);
  return (
    <>
      <Button
        size="lg"
        icon={<History aria-hidden="true" className="h-4 w-4" />}
        disabled={Boolean(blocked) || !gate.allowed}
        disabledReason={blocked ?? gate.reason}
        onClick={() => setOpen(true)}
        className={className}
      >
        Roll back
      </Button>
      {toRevisionId && (
        <ActionConfirm
          open={open}
          onClose={() => setOpen(false)}
          actionId="deploy.rollback"
          input={{ environmentId, toRevisionId }}
          scope={{ projectId, environmentId }}
          title={`Roll ${envName} back${toNumber !== undefined ? ` to revision ${toNumber}` : ""}`}
          description="Runs as a new deployment with its own steps and logs. It restores the system definition, not data written since."
          confirmLabel="Roll back"
          danger
          typeToConfirm={isProd ? envName : undefined}
          onDone={(result) => {
            const next = (result.data as { deploymentId?: string } | undefined)?.deploymentId;
            if (next) router.push(href(`deploys/${encodeURIComponent(next)}`, { env: environmentId }));
          }}
        />
      )}
    </>
  );
}

export interface RetryControlProps {
  deploymentId: string;
  projectId: string;
  environmentId: string;
  revisionId?: string;
  revisionNumber?: number;
  envName: string;
  isProd: boolean;
  gate: ControlGate;
  eligibility?: RetryEligibilityRead;
  blockedPresentation?: "reason" | "button";
  className?: string;
}

/** A GET receipt can offer a review, never permission to run. The existing action still plans and rechecks. */
export function useRetryActionState(p: Pick<RetryControlProps,"deploymentId"|"projectId"|"environmentId"|"revisionId"|"gate"|"revisionNumber"|"eligibility">) {
  const {boot,error}=useShell();
  const e=p.eligibility, s=e?.scope, role=boot?.role;
  const actor=boot?.user?.id ?? (boot?.auth?.configured===false?"local":undefined);
  const roleOk=p.gate.allowed && !error && (role==="editor"||role==="admin") && reviewRecordId(actor);
  const same=!!s && !!boot && roleOk && s.principalId===actor && s.role===role && s.workspaceId===boot.workspace.id && reviewRecordId(s.workspaceId) &&
    [p.projectId,p.environmentId,p.deploymentId,p.revisionId].every(reviewRecordId) && s.projectId===p.projectId && s.environmentId===p.environmentId && s.deploymentId===p.deploymentId && s.revisionId===p.revisionId;
  const checked=Date.parse(e?.checkedAt??""), limit=Date.parse(e?.validUntil??"");
  const current=()=>{const now=Date.now();return same && e?.state==="eligible" && typeof e.approvalRequired==="boolean" && !!e.scopeKey && Number.isFinite(checked) && checked<=now+1000 && now<limit && limit-checked===RETRY_EVIDENCE_MS;};
  const reason=!roleOk ? "editor-required" : e?.state==="checking" ? "checking" : e?.state==="blocked" ? e.reason : e?.state==="stale" || (e?.state==="eligible" && same && !current()) ? "stale" : current() ? "ready" : "unavailable";
  const key=JSON.stringify([e?.scopeKey,actor,role,s?.workspaceId,p.projectId,p.environmentId,p.deploymentId,p.revisionId,e?.checkedAt,e?.validUntil,e?.approvalRequired]);
  return {key,current,allowed:current(),copy:recoveryRetryCopy(reason,p.revisionNumber)};
}

export function RetryControl(props:RetryControlProps) {
  const {className,eligibility,blockedPresentation="button"}=props;
  const info=useRetryActionState(props), reasonId=useId(), reasonRef=useRef<HTMLParagraphElement>(null), ownedFocus=useRef(false);
  const [expiredKey,setExpiredKey]=useState<string>();
  const allowed=info.allowed && expiredKey!==info.key;
  const copy=expiredKey===info.key?recoveryRetryCopy("stale",props.revisionNumber):info.copy;
  useLayoutEffect(()=>{
    if(!allowed && ownedFocus.current && document.activeElement===document.body)reasonRef.current?.focus({preventScroll:true});
    if(!allowed)ownedFocus.current=false;
  },[allowed,info.key]);
  if (!allowed) return <div className="space-y-1.5">
    {blockedPresentation==="button" && <Button variant="quiet" size="lg" disabled aria-describedby={reasonId} className={className}>{copy.actionLabel}</Button>}
    <p id={reasonId} ref={reasonRef} tabIndex={-1} className="rounded-sm text-[13px] leading-5 text-ink-mute focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
      {blockedPresentation==="reason" && <strong className="block font-medium text-ink">{copy.title}</strong>}{copy.detail}
    </p>
    {eligibility?.scopeKey && (eligibility.state==="stale" || eligibility.state==="unavailable" || expiredKey===info.key) &&
      <Button variant="link" size="sm" onClick={eligibility.recheck}>Recheck retry eligibility</Button>}
  </div>;
  return <RetryReviewLeaf key={info.key} {...props} label={copy.actionLabel} current={info.current}
    onOpen={()=>{ownedFocus.current=true;}} onClose={()=>{ownedFocus.current=false;}}
    onStale={()=>{setExpiredKey(info.key);eligibility?.recheck();}}/>;
}

function RetryReviewLeaf({deploymentId,projectId,environmentId,revisionId,eligibility,envName,isProd,label,className,current,onOpen,onClose,onStale}:RetryControlProps & {
  label:string;current:()=>boolean;onOpen:()=>void;onClose:()=>void;onStale:()=>void;
}) {
  const [open,setOpen]=useState(false), active=useRef(false);
  useLayoutEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  const router=useRouter(),href=useProjectHref();
  const check=()=>{if(!active.current)return false;if(current())return true;onStale();return false;};
  return <>
    <Button variant="primary" size="lg" aria-haspopup="dialog" icon={<RotateCcw aria-hidden="true" className="h-4 w-4"/>} className={className}
      onClick={()=>{if(check()){onOpen();setOpen(true);}}}>{label}</Button>
    {open && <ActionConfirm open onClose={()=>{onClose();setOpen(false);}} beforeConfirm={check} actionId="deploy.retry" input={{deploymentId,expectedRevisionId:revisionId,expectedApprovalRequired:eligibility?.approvalRequired,expectedProduction:isProd}} scope={{projectId,environmentId}}
      title={`Retry the recorded revision in ${envName}`} description="Creates a new run of the saved revision on the local Sandbox. It starts from the beginning; it does not deploy your draft."
      confirmLabel="Retry revision" typeToConfirm={isProd?envName:undefined} onDone={result=>{
        if(!active.current || !current())return;
        const out=result.data as {deploymentId?:string;retryOf?:string;revisionId?:string;simulated?:boolean}|undefined;
        if(out?.retryOf===deploymentId && out.revisionId===revisionId && out.simulated===true && out.deploymentId!==deploymentId && reviewRecordId(out.deploymentId))
          router.push(href(`deploys/${encodeURIComponent(out.deploymentId)}`,{env:environmentId}));
      }}/>}
  </>;
}
