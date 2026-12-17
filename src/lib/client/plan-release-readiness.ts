"use client";
/**
 * 49 Deployment readiness — the reads behind the check list.
 *
 * Read-only by construction: `deploy.plan` (or `deploy.apply`) in PLAN mode,
 * the drift route and the secret list. Nothing here executes an action.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ActionPlan } from "@/lib/actions/core";
import type { DriftResponse } from "@/lib/drift";
import { reviewDriftItem } from "@/lib/view/plan-release-redaction";
import { planAction, useJson } from "@/lib/client/api";
import { useSecrets } from "@/lib/client/secrets";
import { driftUrl, type DriftState, type SecretsState } from "@/lib/view/plan-release-readiness";

export interface PlanRead {
  plan: ActionPlan | undefined;
  error: unknown;
  loading: boolean;
}

/**
 * Plan an action read-only. `planKey` changes whenever the draft changes
 * (manifest hash) so the plan follows the working copy; `nonce` forces a
 * re-plan ("Check again").
 */
export function useReleasePlan(
  actionId: "deploy.plan" | "deploy.apply",
  scope: { projectId: string; environmentId: string | undefined },
  planKey: string,
  nonce: number
): PlanRead {
  const [state, setState] = useState<{ key: string; plan?: ActionPlan; error?: unknown }>();
  const { projectId, environmentId } = scope;
  const key = `${actionId}|${projectId}|${environmentId}|${planKey}|${nonce}`;
  useEffect(() => {
    if (!environmentId) return;
    let live = true;
    planAction(actionId, { input: { projectId, environmentId }, scope: { projectId, environmentId } })
      .then((plan) => live && setState({ key, plan }))
      .catch((error: unknown) => live && setState({ key, error }));
    return () => {
      live = false;
    };
  }, [actionId, projectId, environmentId, key]);
  // Keep the previous plan on screen while a re-plan runs; `loading` says so.
  return { plan: state?.plan, error: state?.error, loading: state?.key !== key };
}

export interface ReadinessReads {
  plan: PlanRead;
  drift: DriftState | undefined;
  secrets: SecretsState | undefined;
  /** true until every read has answered once */
  loading: boolean;
  /** true while "Check again" is re-reading */
  rechecking: boolean;
  checkAgain: () => void;
}

export function useReadinessReads(input: {
  projectId: string;
  workspaceId: string | undefined;
  env: { id: string; deployedRevisionId?: string } | undefined;
  manifestHash: string;
}): ReadinessReads {
  const [nonce, setNonce] = useState(0);
  const plan = useReleasePlan("deploy.plan", { projectId: input.projectId, environmentId: input.env?.id }, input.manifestHash, nonce);
  const url = input.env ? driftUrl(input.env) : null;
  const driftRead = useJson<DriftResponse>(url);
  const secretRead = useSecrets(input.workspaceId);

  const drift = useMemo<DriftState | undefined>(() => {
    if (!input.env) return undefined;
    if (!url) return { status: "not_deployed" };
    if (driftRead.data) return { status: "ok", simulated: driftRead.data.simulated, items: driftRead.data.items.map(reviewDriftItem) };
    if (driftRead.error) return { status: "error", message: driftRead.error.message };
    return undefined;
  }, [input.env, url, driftRead.data, driftRead.error]);

  const secrets = useMemo<SecretsState | undefined>(() => {
    if (secretRead.store)
      return { status: "ok", configured: secretRead.store.configured, refs: secretRead.store.secrets.map((s) => s.ref) };
    if (secretRead.error) return { status: "error", message: secretRead.error.message };
    return undefined;
  }, [secretRead.store, secretRead.error]);

  const refreshDrift = driftRead.refresh;
  const refreshSecrets = secretRead.refresh;
  const checkAgain = useCallback(() => {
    setNonce((n) => n + 1);
    refreshDrift();
    refreshSecrets();
  }, [refreshDrift, refreshSecrets]);

  const loading = !plan.plan && !plan.error ? true : drift === undefined || secrets === undefined;
  return { plan, drift, secrets, loading, rechecking: plan.loading || driftRead.loading || secretRead.loading, checkAgain };
}
