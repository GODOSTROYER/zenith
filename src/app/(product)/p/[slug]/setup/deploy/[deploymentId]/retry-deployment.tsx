"use client";
/** A deliberate second attempt of a stopped immutable Sandbox revision, not a replay of a first-service Apply. */
import { useEffect, useState, type ReactNode } from "react";
import type { ActionPlan, ActionResult } from "@/lib/actions/core";
import { planAction } from "@/lib/client/api";
import type { Environment } from "@/lib/domain/types";
import { retryBlockedReason } from "@/lib/view/setup-deploy";
import { Button } from "@/components/ui/button";
import { ActionConfirm } from "@/components/screens/action-confirm";
import { useRequiredRole } from "@/components/deploy/caller-role";
import { useShell } from "@/components/shell/shell-context";

export interface RetryDeployment {
  button: ReactNode;
  reason?: string;
  dialog: ReactNode;
}

export function useRetryDeployment({ projectId, deploymentId, environment, onStarted }: {
  projectId: string;
  deploymentId?: string;
  environment: Pick<Environment, "id" | "name" | "class"> | undefined;
  onStarted: (deploymentId: string) => void;
}): RetryDeployment {
  const { boot } = useShell();
  const fallbackRole = useRequiredRole("deploy.retry", "editor");
  const [checked, setChecked] = useState<{ key: string; plan?: ActionPlan; error?: string }>();
  const [confirming, setConfirming] = useState<string>();
  const environmentId = environment?.id;
  const key = JSON.stringify([projectId, environmentId, deploymentId]);

  useEffect(() => {
    if (!environmentId || !deploymentId) return;
    let current = true;
    planAction("deploy.retry", { input: { deploymentId }, scope: { projectId, environmentId } })
      .then(plan => current && setChecked({ key, plan }))
      .catch(() => current && setChecked({ key, error: "Could not check this recorded revision. Refresh before retrying." }));
    return () => { current = false; };
  }, [key, projectId, environmentId, deploymentId]);

  const status = checked?.key === key ? checked : undefined;
  const reason = !environment || !deploymentId ? "Select a stopped deployment in this project."
    : !status?.plan ? status?.error ?? "Checking whether this revision can be retried…"
    : retryBlockedReason(status.plan, boot?.role, fallbackRole);
  const started = (outcome: ActionResult) => {
    const id = (outcome.data as { deploymentId?: string } | undefined)?.deploymentId;
    if (outcome.ok && id) onStarted(id);
  };
  return {
    button: <Button variant="primary" block onClick={() => setConfirming(key)} disabled={!!reason} disabledReason={reason}>Review retry</Button>,
    reason,
    dialog: environment && deploymentId && !reason ? (
      <ActionConfirm open={confirming === key} onClose={() => setConfirming(undefined)}
        actionId="deploy.retry" input={{ deploymentId }} scope={{ projectId, environmentId }}
        title={`Retry the recorded revision in ${environment.name}`}
        description="Re-runs all steps of this saved Sandbox revision. Changes to your draft are not included."
        confirmLabel="Retry revision" typeToConfirm={environment.class === "production" ? environment.name : undefined}
        onDone={started} />
    ) : null,
  };
}
