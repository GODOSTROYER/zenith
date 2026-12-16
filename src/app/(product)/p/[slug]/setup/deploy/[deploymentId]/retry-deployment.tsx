"use client";
/**
 * 04e "Retry deployment": the real `deploy.apply {environmentId}`. The draft is
 * unchanged after a stopped deployment, so applying it again snapshots the same
 * working copy as revision N+1 (map §04e). The button is gated by `deploy.plan`
 * — the server's own `blocked` reason and `requiredRole` — before it is pressed.
 * Production keeps its typed confirmation (PLAN D9) through `ActionConfirm`.
 */
import { useEffect, useState, type ReactNode } from "react";
import type { ActionPlan, ActionResult } from "@/lib/actions/core";
import { planAction } from "@/lib/client/api";
import type { Environment } from "@/lib/domain/types";
import { retryBlockedReason } from "@/lib/view/setup-deploy";
import { Button } from "@/components/ui/button";
import { ActionConfirm } from "@/components/screens/action-confirm";
import { useRunAction } from "@/components/screens/use-run-action";
import { useRequiredRole } from "@/components/deploy/caller-role";
import { useShell } from "@/components/shell/shell-context";

export interface RetryDeployment {
  /** the primary button */
  button: ReactNode;
  /** why it is disabled, as visible text (the tooltip alone is not enough on touch) */
  reason?: string;
  /** the production confirm dialog, rendered once anywhere on the page */
  dialog: ReactNode;
}

export function useRetryDeployment({
  projectId,
  environment,
  onStarted,
}: {
  projectId: string;
  environment: Pick<Environment, "id" | "name" | "class"> | undefined;
  onStarted: (deploymentId: string) => void;
}): RetryDeployment {
  const { boot } = useShell();
  const fallbackRole = useRequiredRole("deploy.apply", "editor");
  const [plan, setPlan] = useState<ActionPlan>();
  const [confirming, setConfirming] = useState(false);
  const { run, busy } = useRunAction();
  const environmentId = environment?.id;
  const scope = { projectId, environmentId };

  useEffect(() => {
    if (!environmentId) return;
    let alive = true;
    planAction("deploy.plan", { input: { environmentId }, scope: { projectId, environmentId } })
      .then((p) => alive && setPlan(p))
      .catch(() => alive && setPlan(undefined));
    return () => {
      alive = false;
    };
  }, [projectId, environmentId]);

  const reason = environment
    ? retryBlockedReason(plan, boot?.role, fallbackRole)
    : "The environment of this deployment is not in this project any more.";

  const started = (result: ActionResult | undefined) => {
    const id = (result?.data as { deploymentId?: string } | undefined)?.deploymentId;
    if (id) onStarted(id);
  };

  const isProd = environment?.class === "production";
  const onClick = async () => {
    if (!environment) return;
    if (isProd) {
      setConfirming(true);
      return;
    }
    started(await run("deploy.apply", { input: { environmentId: environment.id }, scope }));
  };

  return {
    button: (
      <Button variant="primary" block onClick={onClick} busy={busy} disabled={Boolean(reason)} disabledReason={reason}>
        Retry deployment
      </Button>
    ),
    reason,
    dialog:
      isProd && environment ? (
        <ActionConfirm
          open={confirming}
          onClose={() => setConfirming(false)}
          actionId="deploy.apply"
          input={{ environmentId: environment.id }}
          scope={scope}
          title={`Retry the deployment to ${environment.name}`}
          description="Deploys your saved draft as a new revision. The stopped revision stays in the history."
          confirmLabel="Retry deployment"
          typeToConfirm={environment.name}
          onDone={started}
        />
      ) : null,
  };
}
