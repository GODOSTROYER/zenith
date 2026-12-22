"use client";
/**
 * Plan-first for panel edits (PLAN D9). A panel collects its edits locally;
 * its "Done" calls `plan()`, shows `preview` (risk, est. cost delta, blockers,
 * approval) inline, and `apply()` stages the edit through the same server
 * action the API and Gimbal use. Nothing runs without a plan first.
 *
 * Ported from `inspector/plan-first.tsx` (state machine, error text, content-keyed
 * idempotency) without its UI, so a panel draws the preview in its own footer.
 *
 *   const edit = useStagedEdit("system.updateService", { serviceId, replicas });
 *   <Button busy={edit.planning} onClick={edit.plan}>Done</Button>
 *   {edit.preview && <>… est. <CostDelta usd={edit.preview.costDeltaUsd} /> …
 *     <Button busy={edit.applying} disabled={!!edit.preview.blocked} onClick={edit.apply}>Apply</Button></>}
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ActionPlan, ActionResult, Risk, Role } from "@/lib/actions/core";
import { reviewedCreateKey,reviewedCreateInput } from "@/lib/view/environment-create-review";
import { ApiError, executeAction, planAction } from "@/lib/client/api";
import { useProjectDataOptional } from "@/components/shell/project-context";
import { useShellOptional } from "@/components/shell/shell-context";
import { roleShortfall } from "@/lib/domain/roles";
import { useToasts } from "@/components/ui/toast";

export interface StagedEditScope {
  projectId?: string;
  environmentId?: string;
}

export interface StagedEditPreview {
  /** the server's own plan, unchanged */
  plan: ActionPlan;
  summary: string;
  risk: Risk;
  /** est. monthly cost change, USD — always shown with `est.` */
  costDeltaUsd: number;
  /** why execute would refuse (server `blocked`, or the caller's role is short); the apply control must be disabled */
  blocked?: string;
  warnings: string[];
  requiresApproval: boolean;
}

export interface StagedEditError {
  message: string;
  fix?: string;
}

export type StagedEditState =
  | { at: "idle" }
  | { at: "planning" }
  | { at: "preview"; preview: StagedEditPreview }
  | { at: "applying"; preview: StagedEditPreview }
  | { at: "applied"; result: ActionResult }
  | { at: "error"; error: StagedEditError; preview?: StagedEditPreview };

export interface StagedEdit {
  /** ask the server for the plan of this edit */
  plan(): Promise<StagedEditPreview | undefined>;
  planning: boolean;
  /** the plan to show inline; null until planned (and after apply/reset) */
  preview: StagedEditPreview | null;
  /** execute the previewed plan; resolves to the result when it ran */
  apply(): Promise<ActionResult | undefined>;
  applying: boolean;
  /** the last result, once applied */
  result: ActionResult | null;
  error: StagedEditError | null;
  /** back to idle: discard the preview, error and result */
  reset(): void;
}

export interface StagedEditOptions {
  scope?: StagedEditScope;
  /** after a successful apply (the project is refreshed already) */
  onApplied?: (result: ActionResult) => void;
  /** toast the result summary on success (default true) */
  toast?: boolean;
  /** injected in tests */
  runner?: StagedEditRunner;
}

export interface StagedEditRunner {
  planAction: typeof planAction;
  executeAction: typeof executeAction;
}

const DEFAULT_RUNNER: StagedEditRunner = { planAction, executeAction };

/* ------------------------------ pure helpers ------------------------------ */

export function toPreview(plan: ActionPlan, role?: Role | null): StagedEditPreview {
  const shortfall = roleShortfall(plan.requiredRole, role);
  return {
    plan,
    summary: plan.summary,
    risk: plan.risk,
    costDeltaUsd: plan.costDeltaUsd,
    blocked: plan.blocked ?? shortfall,
    warnings: plan.warnings,
    requiresApproval: plan.requiresApproval,
  };
}

export function toStagedError(err: unknown): StagedEditError {
  if (err instanceof ApiError) return { message: err.message, fix: err.fix ?? "Check the values and try again." };
  if (err instanceof Error) return { message: err.message, fix: "Check the values and try again." };
  return { message: "Something went wrong.", fix: "Check the values and try again." };
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
    .join(",")}}`;
}

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * Content-keyed: a retried or double-clicked apply replays the first result
 * instead of applying twice; the same edit against a working copy that has
 * since moved is a new intent.
 */
export function stagedIdempotencyKey(actionId: string, intent: unknown, base?: unknown): string {
  return `${actionId}-${fnv1a(canonical({ intent, base })).toString(36)}`;
}

/** One planning step of the state machine. */
export async function planStep(
  runner: StagedEditRunner,
  actionId: string,
  call: { input: unknown; scope: StagedEditScope },
  role?: Role | null
): Promise<StagedEditState> {
  try {
    const plan = await runner.planAction(actionId, call);
    return { at: "preview", preview: toPreview(plan, role) };
  } catch (err) {
    return { at: "error", error: toStagedError(err) };
  }
}

/** One apply step of the state machine. Refuses to run a blocked preview. */
export async function applyStep(
  runner: StagedEditRunner,
  actionId: string,
  call: { input: unknown; scope: StagedEditScope; idempotencyKey: string },
  preview: StagedEditPreview
): Promise<StagedEditState> {
  if (preview.blocked) return { at: "error", error: { message: preview.blocked }, preview };
  try {
    const result = await runner.executeAction(actionId,actionId==="env.create"
      ? {...call,idempotencyKey:reviewedCreateKey(actionId,preview.plan)??call.idempotencyKey,input:reviewedCreateInput(actionId,call.input,preview.plan)} : call);
    if (!result.ok)
      return { at: "error", error: { message: result.summary, fix: result.error ?? "Adjust the change and try again." }, preview };
    return { at: "applied", result };
  } catch (err) {
    return { at: "error", error: toStagedError(err), preview };
  }
}

/* ---------------------------------- hook ---------------------------------- */

export function useStagedEdit(
  actionId: string,
  input: Record<string, unknown>,
  options: StagedEditOptions = {}
): StagedEdit {
  const project = useProjectDataOptional();
  const shell = useShellOptional();
  const toasts = useToasts();
  const [state, setState] = useState<StagedEditState>({ at: "idle" });
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  // Latest values without re-creating the callbacks on every keystroke.
  const latest = useRef({ actionId, input, options, project, shell, toasts });
  useEffect(() => {
    latest.current = { actionId, input, options, project, shell, toasts };
  });

  // A preview is a plan of *that* input; editing the input invalidates it.
  const inputKey = canonical({ actionId, input });
  const planned = useRef<string | null>(null);
  /** the exact call the current preview is a plan of */
  const plannedCall = useRef<{ actionId: string; input: Record<string, unknown> } | null>(null);
  useEffect(() => {
    if (planned.current !== null && planned.current !== inputKey) {
      planned.current = null;
      plannedCall.current = null;
      setState((s) => (s.at === "applying" || s.at === "planning" ? s : { at: "idle" }));
    }
  }, [inputKey]);

  const scopeOf = () => {
    const { options: o, project: p } = latest.current;
    const own = Object.fromEntries(Object.entries(o.scope ?? {}).filter(([, v]) => v !== undefined));
    return { projectId: p?.project.id, environmentId: p?.selectedEnvId, ...own };
  };

  const plan = useCallback(async () => {
    const { actionId: id, input: inp, options: o, shell: sh } = latest.current;
    setState({ at: "planning" });
    const key = canonical({ actionId: id, input: inp });
    planned.current = key;
    const next = await planStep(o.runner ?? DEFAULT_RUNNER, id, { input: inp, scope: scopeOf() }, sh?.boot?.role);
    // The input changed while this plan was in flight: it is a plan of
    // something nobody is editing any more, so it is never shown or applied.
    if (planned.current !== key) {
      setState({ at: "idle" });
      return undefined;
    }
    plannedCall.current = { actionId: id, input: inp };
    setState(next);
    return next.at === "preview" ? next.preview : undefined;
     
  }, []);

  const preview = state.at === "preview" || state.at === "applying" ? state.preview : state.at === "error" ? (state.preview ?? null) : null;

  const apply = useCallback(async () => {
    const current = stateRef.current;
    const pv = current.at === "preview" ? current.preview : current.at === "error" ? current.preview : undefined;
    if (!pv) return undefined;
    const call = plannedCall.current;
    if (!call) return undefined;
    // Execute exactly what was planned — never a newer input than the preview shows.
    const { actionId: id, input: inp } = call;
    const { options: o, project: p, toasts: t } = latest.current;
    setState({ at: "applying", preview: pv });
    const scope = scopeOf();
    const next = await applyStep(
      o.runner ?? DEFAULT_RUNNER,
      id,
      { input: inp, scope, idempotencyKey: stagedIdempotencyKey(id, { input: inp, scope }, p?.project.workingManifest) },
      pv
    );
    setState(next);
    if (next.at !== "applied") return undefined;
    if (o.toast !== false) t.push({ title: next.result.summary, kind: "ok" });
    p?.refresh();
    o.onApplied?.(next.result);
    return next.result;
     
  }, []);

  const reset = useCallback(() => {
    planned.current = null;
    plannedCall.current = null;
    setState({ at: "idle" });
  }, []);

  return {
    plan,
    planning: state.at === "planning",
    preview,
    apply,
    applying: state.at === "applying",
    result: state.at === "applied" ? state.result : null,
    error: state.at === "error" ? state.error : null,
    reset,
  };
}
