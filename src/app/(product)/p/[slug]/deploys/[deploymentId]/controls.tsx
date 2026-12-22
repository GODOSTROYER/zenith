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
import { useState, type ReactNode } from "react";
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
  envName: string;
  isProd: boolean;
  gate: ControlGate;
  className?: string;
}

export function RetryControl({ deploymentId, projectId, environmentId, envName, isProd, gate, className }: RetryControlProps) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const href = useProjectHref();
  return (
    <>
      <Button variant="primary" size="lg" icon={<RotateCcw aria-hidden="true" className="h-4 w-4" />}
        disabled={!gate.allowed} disabledReason={gate.reason} onClick={() => setOpen(true)} className={className}>
        Review retry
      </Button>
      <ActionConfirm
        open={open}
        onClose={() => setOpen(false)}
        actionId="deploy.retry"
        input={{ deploymentId }}
        scope={{ projectId, environmentId }}
        title={`Retry the recorded revision in ${envName}`}
        description="Only the exact saved revision can be retried on a local Sandbox. This reruns all steps; your draft does not deploy."
        confirmLabel="Retry revision"
        typeToConfirm={isProd ? envName : undefined}
        onDone={result => {
          const id = (result.data as { deploymentId?: string } | undefined)?.deploymentId;
          if (id) router.push(href(`deploys/${encodeURIComponent(id)}`, { env: environmentId }));
        }}
      />
    </>
  );
}
