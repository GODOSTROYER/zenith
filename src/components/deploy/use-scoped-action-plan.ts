"use client";
import { useEffect, useState } from "react";
import type { ActionPlan } from "@/lib/actions/core";
import { planAction, type ActionCall } from "@/lib/client/api";

type ReviewRequest = { actionId: string; call: ActionCall; revisionToken?: string };
type Result = { key: string; plan?: ActionPlan; failed?: boolean };

/** Read-only action plan, keyed by exact facts; never render a previous target's price or verdict. */
export function useScopedActionPlan(request?: ReviewRequest) {
  const key = request ? JSON.stringify(request) : "";
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    if (!key) return;
    let current = true;
    const { actionId, call } = JSON.parse(key) as ReviewRequest;
    planAction(actionId, call)
      .then(plan => { if (current) setResult({ key, plan }); })
      .catch(() => { if (current) setResult({ key, failed: true }); });
    return () => { current = false; };
  }, [key]);
  const current = result?.key === key ? result : undefined;
  return { plan: current?.plan, failed: current?.failed, loading: Boolean(key && !current) };
}
