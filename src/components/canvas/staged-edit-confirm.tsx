"use client";
/**
 * The plan-first confirm for a single canvas edit (connect two services,
 * remove a node): plan → the server's summary, risk, est. cost and blockers →
 * apply. `useStagedEdit` underneath, so it is the same path a panel's "Done"
 * takes (PLAN D9). Dialog-sized; a panel draws its own footer instead.
 */
import { useState } from "react";
import { Ban } from "lucide-react";
import { Button, type ButtonVariant } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Chip } from "@/components/ui/chip";
import { CostDelta } from "@/components/ui/cost-delta";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RiskBadge } from "@/components/ui/risk-badge";
import type { ActionResult } from "@/lib/actions/core";
import { cx } from "@/lib/format";
import { useStagedEdit } from "./use-staged-edit";

export interface StagedEditConfirmProps {
  actionId: string;
  input: Record<string, unknown>;
  /** the button that asks for the plan: "Preview the connection" */
  label: string;
  variant?: ButtonVariant;
  /** when set, this exact text must be typed before a high-risk (or any, with `confirmWhen="always"`) apply */
  confirmName?: string;
  confirmWhen?: "always" | "high-risk";
  onDone?: (result: ActionResult) => void;
  onCancel?: () => void;
  className?: string;
}

export function StagedEditConfirm({
  actionId,
  input,
  label,
  variant = "primary",
  confirmName,
  confirmWhen = "always",
  onDone,
  onCancel,
  className,
}: StagedEditConfirmProps) {
  const edit = useStagedEdit(actionId, input, { onApplied: onDone });
  const [typed, setTyped] = useState("");
  const { preview, error } = edit;

  if (error && !preview)
    return (
      <Callout
        tone="err"
        className={className}
        actions={
          <>
            <Button size="sm" variant="quiet" onClick={() => void edit.plan()}>
              Try again
            </Button>
            <Button size="sm" variant="ghost" onClick={edit.reset}>
              Dismiss
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink">{error.message}</p>
        {error.fix && <p className="mt-1 text-[12.5px] text-ink-mute">{error.fix}</p>}
      </Callout>
    );

  if (preview) {
    const wantsTyping = Boolean(confirmName) && (confirmWhen === "always" || preview.risk === "high");
    const needsTyping = wantsTyping && typed.trim() !== confirmName;
    return (
      <div className={cx("space-y-3 rounded-card border p-3", preview.blocked ? "border-err/30 bg-err-dim" : "border-line bg-bg1", className)}>
        <div className="flex items-start justify-between gap-3">
          <p className="text-[13px] text-ink">{preview.summary}</p>
          <div className="flex shrink-0 items-center gap-1.5">
            {preview.requiresApproval && (
              <Chip tone="prod" title="Policy on this environment requires a human approval before it runs.">
                approval required
              </Chip>
            )}
            <RiskBadge level={preview.risk} />
          </div>
        </div>
        {preview.blocked && (
          <p role="alert" className="flex gap-1.5 text-[12.5px] text-ink">
            <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0 text-err" aria-hidden="true" />
            <span>{preview.blocked}</span>
          </p>
        )}
        {preview.plan.details.length > 0 && (
          <ul className="space-y-1 text-[12.5px] text-ink-mute">
            {preview.plan.details.map((d, i) => (
              <li key={i}>· {d}</li>
            ))}
          </ul>
        )}
        {preview.warnings.length > 0 && (
          <Callout tone="warn" compact>
            <ul className="space-y-1">
              {preview.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </Callout>
        )}
        <p className="border-t border-line pt-2.5 text-[12px] text-ink-faint">
          est. cost change <CostDelta usd={preview.costDeltaUsd} />
        </p>
        {error && (
          <p role="alert" className="text-[12.5px] text-err">
            {error.message}
            {error.fix ? ` ${error.fix}` : ""}
          </p>
        )}
        {wantsTyping && !preview.blocked && (
          <Field label={`Type "${confirmName}" to confirm`} help="Destructive changes are typed out in full, on purpose.">
            <Input value={typed} mono autoFocus onChange={(e) => setTyped(e.target.value)} placeholder={confirmName} />
          </Field>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {!preview.blocked && (
            <Button
              size="sm"
              variant={preview.risk === "high" ? "danger" : "primary"}
              busy={edit.applying}
              disabled={needsTyping}
              disabledReason={needsTyping ? `Type "${confirmName}" above to confirm this change.` : undefined}
              onClick={() => void edit.apply()}
            >
              {preview.risk === "high" ? "Apply anyway" : "Apply"}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={edit.applying}
            disabledReason={edit.applying ? "The change is being applied." : undefined}
            onClick={() => {
              setTyped("");
              edit.reset();
            }}
          >
            Back
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={cx("flex items-center gap-2", className)}>
      <Button size="sm" variant={variant} busy={edit.planning} onClick={() => void edit.plan()}>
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
