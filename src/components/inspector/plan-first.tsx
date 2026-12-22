"use client";
import { useState } from "react";
import { Ban } from "lucide-react";
import { Button, type ButtonVariant } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Chip } from "@/components/ui/chip";
import { CostDelta } from "@/components/ui/cost-delta";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RiskBadge } from "@/components/ui/risk-badge";
import { useToasts } from "@/components/ui/toast";
import { useProjectData } from "@/components/shell/project-context";
import { useShell } from "@/components/shell/shell-context";
import { RoleChip, roleShortfall } from "@/components/screens/shared";
import { ApiError, executeAction, planAction } from "@/lib/client/api";
import type { ActionPlan, ActionResult } from "@/lib/actions/core";
import { cx } from "@/lib/format";
import { privateVariablePlan, variableEffect, VARIABLE_PLAN_BLOCKED } from "@/lib/view/draft-variable-plan";
import { idempotencyKey } from "./logic";

export interface PlanFirstProps {
  actionId: string;
  /** flat action input; scope is passed separately */
  input: Record<string, unknown>;
  scope?: { projectId?: string; environmentId?: string };
  label: string;
  accessibleLabel?: string;
  privateVariable?: boolean;
  variant?: ButtonVariant;
  disabled?: boolean;
  /** required when disabled — product law: no silently dead controls */
  disabledReason?: string;
  /** when set, the exact text must be typed before the action can run */
  confirmName?: string;
  /**
   * "high-risk" asks for the typed name only when the server's own plan comes
   * back high risk — so the ceremony matches the actual consequence rather
   * than a guess made before planning.
   */
  confirmWhen?: "always" | "high-risk";
  onDone?: (result: ActionResult) => void;
  onCancel?: () => void;
  className?: string;
}

type Stage =
  | { at: "idle" }
  | { at: "planning" }
  | { at: "preview"; plan: ActionPlan }
  | { at: "running"; plan: ActionPlan }
  | { at: "error"; message: string; fix?: string };

/**
 * Plan before apply, everywhere. The preview is the real ActionPlan from the
 * server — the same object the API and the Navigator see — so what you read is
 * exactly what will run.
 */
function sameInput(a:Record<string,unknown>,b:Record<string,unknown>){const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(key=>a[key]===b[key]);}
function ScopedVariablePlan(props:PlanFirstProps){
  const { project,manifestHash }=useProjectData();
  const base=manifestHash??project.workingManifest;
  // A previously returned plan is never allowed to submit a newly typed value, even when the user changes it back.
  const [seen,setSeen]=useState({input:props.input,project:project.id,base,version:0});
  if(seen.project!==project.id||seen.base!==base||!sameInput(seen.input,props.input)){
    setSeen({input:props.input,project:project.id,base,version:seen.version+1});
    return null;
  }
  return <PlanFirstInner key={seen.version} {...props}/>;
}
export function PlanFirst(props:PlanFirstProps){return props.privateVariable?<ScopedVariablePlan {...props}/>:<PlanFirstInner {...props}/>;}

function PlanFirstInner({
  actionId,
  input,
  scope,
  label,
  accessibleLabel,
  privateVariable = false,
  variant = "primary",
  disabled = false,
  disabledReason,
  confirmName,
  confirmWhen = "always",
  onDone,
  onCancel,
  className,
}: PlanFirstProps) {
  const { project, refresh } = useProjectData();
  const { boot } = useShell();
  const toasts = useToasts();
  const [stage, setStage] = useState<Stage>({ at: "idle" });
  const [typed, setTyped] = useState("");

  const effScope = { projectId: project.id, ...scope };

  const fail = (err: unknown) => {
    const e = err instanceof ApiError ? err : undefined;
    setStage({
      at: "error",
      message: privateVariable ? VARIABLE_PLAN_BLOCKED : e?.message ?? (err instanceof Error ? err.message : "Something went wrong."),
      fix: privateVariable ? undefined : e?.fix ?? "Check the values above and try again.",
    });
  };

  const startPlan = async () => {
    setStage({ at: "planning" });
    setTyped("");
    try {
      const plan = await planAction(actionId, { input, scope: effScope, ...(privateVariable?{presentation:"variable-review" as const}:{}) });
      setStage({ at: "preview", plan });
    } catch (err) {
      fail(err);
    }
  };

  const apply = async (plan: ActionPlan) => {
    setStage({ at: "running", plan });
    try {
      const result = await executeAction(actionId, {
        input,
        scope: effScope,
        ...(privateVariable?{presentation:"variable-review" as const,expectedVariableEffect:variableEffect(plan,actionId,input)}:{}),
        // Content-keyed, like the deploy dock: a double-click or a retried
        // request replays the first result instead of applying twice. The
        // working copy is part of the key, so re-running the same edit after
        // the system moved is a new intent, not a replay.
        idempotencyKey: idempotencyKey(actionId, { input, scope: effScope, ...(privateVariable?{effect:variableEffect(plan,actionId,input)}:{}) }, project.workingManifest),
      });
      if (!result.ok) {
        setStage({
          at: "error",
          message: privateVariable ? "The outcome could not be confirmed. Reload the draft and review it before trying again." : result.summary,
          fix: privateVariable ? undefined : result.error ?? "Adjust the change and try again.",
        });
        return;
      }
      toasts.push({ title: privateVariable ? "Configuration change applied." : result.summary, kind: "ok" });
      setStage({ at: "idle" });
      refresh();
      onDone?.(result);
    } catch (err) {
      fail(err);
    }
  };

  if (stage.at === "error")
    return (
      <Callout
        tone="err"
        className={className}
        actions={
          <>
            <Button size="sm" variant="quiet" onClick={startPlan}>
              Try again
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setStage({ at: "idle" })}>
              Dismiss
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink">{stage.message}</p>
        {stage.fix && <p className="mt-1 text-[12.5px] text-ink-mute">{stage.fix}</p>}
      </Callout>
    );

  if (stage.at === "preview" || stage.at === "running") {
    const { plan } = stage;
    const copy=privateVariable ? privateVariablePlan(actionId,input,plan) : plan;
    const running = stage.at === "running";
    const wantsTyping = Boolean(confirmName) && (confirmWhen === "always" || plan.risk === "high");
    const needsTyping = wantsTyping && typed.trim() !== confirmName;
    // The server says execute would refuse this exact input — bad values, a
    // stale working copy, a role that is not enough. `blocked` carries the
    // reason and the fix, so nothing here has to guess from the summary text.
    const shortfall = roleShortfall(plan.requiredRole, boot?.role);
    const blocked = copy.blocked ?? shortfall;
    // Only a surface that sent a concurrency token can be refused for a stale
    // one, and reloading is what fixes that.
    // TODO(ceiling): shown for any refusal on a token-carrying input (a role block
    // included) — narrow it if a reason code ever lands beside `blocked`.
    const sentHash = typeof input.expectedHash === "string";

    return (
      <div
        className={cx(
          "animate-enter space-y-3 rounded-card border p-3",
          blocked ? "border-err/30 bg-err-dim" : "border-line bg-bg1",
          className
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <p className="text-[13px] text-ink">{copy.summary}</p>
          <div className="flex shrink-0 items-center gap-1.5">
            {plan.requiresApproval && (
              <Chip tone="prod" title="Policy on this environment requires a human approval before it runs.">
                approval required
              </Chip>
            )}
            {plan.requiredRole && <RoleChip required={plan.requiredRole} shortfall={shortfall} />}
            <RiskBadge level={plan.risk} />
          </div>
        </div>

        {blocked && (
          <p role="alert" className="flex gap-1.5 text-[12.5px] text-ink">
            <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0 text-err" aria-hidden="true" />
            <span>{blocked}</span>
          </p>
        )}

        {copy.details.length > 0 && (
          <ul className="space-y-1 text-[12.5px] text-ink-mute">
            {copy.details.map((d, i) => (
              <li key={i} className="flex gap-1.5">
                <span aria-hidden="true" className="text-ink-faint">
                  ·
                </span>
                <span>{d}</span>
              </li>
            ))}
          </ul>
        )}

        {copy.warnings.length > 0 && (
          <Callout tone="warn" compact>
            <ul className="space-y-1">
              {copy.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </Callout>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-line pt-2.5">
          <span className="text-[12px] text-ink-faint">
            est. cost change <CostDelta usd={plan.costDeltaUsd} />
          </span>
        </div>

        {/* Typing a name to confirm something that cannot run is theatre. */}
        {wantsTyping && !blocked && (
          <Field
            label={`Type "${confirmName}" to confirm`}
            help="Destructive changes are typed out in full, on purpose."
          >
            <Input
              value={typed}
              mono
              autoFocus
              onChange={(e) => setTyped(e.target.value)}
              placeholder={confirmName}
            />
          </Field>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {/* Nothing to apply: the refusal above is the whole story. */}
          {!blocked && (
            <Button
              size="sm"
              variant={plan.risk === "high" ? "danger" : "primary"}
              busy={running}
              disabled={needsTyping}
              disabledReason={
                needsTyping ? `Type "${confirmName}" above to confirm this change.` : undefined
              }
              onClick={() => apply(plan)}
            >
              {plan.risk === "high" ? "Apply anyway" : "Apply"}
            </Button>
          )}
          {blocked && sentHash && (
            <Button
              size="sm"
              variant="quiet"
              title="Re-reads the working copy this preview was built from, then plan again."
              onClick={() => {
                refresh();
                setStage({ at: "idle" });
              }}
            >
              Reload the working copy
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={running}
            disabledReason={running ? "The change is being applied." : undefined}
            onClick={() => setStage({ at: "idle" })}
          >
            {blocked ? "Back to the form" : "Back"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={cx("flex items-center gap-2", className)}>
      <Button
        size="sm"
        variant={variant}
        aria-label={accessibleLabel}
        busy={stage.at === "planning"}
        disabled={disabled}
        disabledReason={disabledReason}
        onClick={startPlan}
      >
        {label}
      </Button>
      {onCancel && (
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      )}
    </div>
  );
}
