"use client";
import { classifyAccountReadFailure } from "@/lib/view/account-read-failure";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

export const ACCOUNT_READ_TIMEOUT_MS = 20_000;
type Scope = { key: string };
type Result<T> = { scope: Scope; phase: "loading" | "ready" | "error"; data?: T; error?: unknown;
  pending: boolean; failedAgain: boolean; restored: boolean; lastGood?: T; lastGoodAt?: number };
const blank = <T,>(scope: Scope): Result<T> => ({ scope, phase: "loading", pending: false, failedAgain: false, restored: false });

/** Focus is lent to a user-initiated reload, not owned by a background read. */
function trackFocus(button: HTMLButtonElement | null) {
  if (!button || document.activeElement !== button) return;
  let owns = true;
  const abandon = () => { owns = false; };
  const focus = (event: FocusEvent) => { if (event.target !== button && event.target !== document.body) abandon(); };
  const pointer = (event: PointerEvent) => { if (event.target instanceof Node && !button.contains(event.target)) abandon(); };
  const key = (event: KeyboardEvent) => { if (event.key === "Tab") abandon(); };
  document.addEventListener("focusin", focus, true);
  document.addEventListener("pointerdown", pointer, true);
  document.addEventListener("keydown", key, true);
  window.addEventListener("blur", abandon);
  return {
    mayRestore: () => owns && (document.activeElement === button || document.activeElement === document.body),
    dispose: () => {
      document.removeEventListener("focusin", focus, true);
      document.removeEventListener("pointerdown", pointer, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", abandon);
    },
  };
}

/** Only confirmed transient read errors can retain a prior *same-principal*,
 * same-workspace result; unread/unknown authority is not a cached grant. */
function transient(error: unknown) {
  const status = typeof error === "object" && error !== null && "status" in error ? error.status : undefined;
  // A retryable UI is not evidence for reusing stored data (e.g. 404/unknown).
  return classifyAccountReadFailure(error) === "transient" && typeof status === "number" && Number.isInteger(status)
    && (status === 408 || status === 429 || (status >= 500 && status < 600));
}

/** `scopeKey` must name the already authorized workspace + principal (+ role).
 * `read` is a pure scoped inventory GET; no retry/polling or provider mutation.
 * Fresh data and a stale, read-only lastGood are deliberately separate. */
export function useAccountReload<T>(scopeKey: string, read: (signal: AbortSignal) => Promise<T>) {
  const scope = useMemo(() => ({ key: scopeKey }), [scopeKey]);
  const [result, setResult] = useState<Result<T>>(() => blank(scope));
  const alive = useRef<{ scope: Scope } | null>(null);
  const currentRead = useRef(read);
  const inFlight = useRef<{cancel:()=>void} | null>(null);
  const good = useRef<{ value: T; at: number } | undefined>(undefined);
  const reloadRef = useRef<HTMLButtonElement | null>(null);
  const restoredRef = useRef<HTMLHeadingElement | null>(null);
  const focus = useRef<ReturnType<typeof trackFocus>>(undefined);
  const releaseFocus = useCallback(() => { focus.current?.dispose(); focus.current = undefined; }, []);
  useLayoutEffect(() => { currentRead.current = read; }, [read]);

  const run = useCallback(async (identity: {scope:Scope}, manual: boolean) => {
    if (!identity.scope.key || alive.current !== identity || inFlight.current) return;
    const controller = new AbortController();
    let end!: (expired:boolean)=>void;
    const stopped = new Promise<never>((_, reject) => {
      end = (expired:boolean) => {
        if (controller.signal.aborted) return;
        // Settle the local guard even if an implementation ignores its signal.
        reject(expired ? {status:408} : new Error("Inventory read cancelled."));
        controller.abort();
      };
    });
    const token = {cancel:()=>end(false)};
    inFlight.current = token;
    const timer = window.setTimeout(()=>end(true), ACCOUNT_READ_TIMEOUT_MS);
    releaseFocus();
    if (manual) {
      focus.current = trackFocus(reloadRef.current);
      setResult(last => ({ ...(last.scope === identity.scope ? last : blank<T>(identity.scope)), pending: true, failedAgain: false, restored: false }));
    }
    try {
      const data = await Promise.race([currentRead.current(controller.signal), stopped]);
      if (alive.current !== identity || inFlight.current !== token) return;
      const at = Date.now();
      good.current = {value:data,at};
      setResult({scope:identity.scope,phase:"ready",data,pending:false,failedAgain:false,restored:manual,lastGoodAt:at});
    } catch (error) {
      if (alive.current !== identity || inFlight.current !== token) return;
      if (!transient(error)) good.current = undefined;
      const saved = good.current;
      // A transient failure retains the same Reload button. Sign-in/access
      // loss removes it; lend focus to the replacement's heading after commit.
      if (!manual || classifyAccountReadFailure(error) === "transient") releaseFocus();
      setResult({scope:identity.scope,phase:"error",error,pending:false,failedAgain:manual,restored:false,
        ...(saved ? {lastGood:saved.value,lastGoodAt:saved.at} : {})});
    } finally { window.clearTimeout(timer); if (inFlight.current === token) inFlight.current = null; }
  }, [releaseFocus]);

  useLayoutEffect(() => {
    const identity = {scope};
    alive.current = identity; inFlight.current = null; good.current = undefined; releaseFocus();
    // The first StrictMode setup is cancelled before its microtask can read.
    void Promise.resolve().then(() => run(identity, false));
    return () => { alive.current = null; const old = inFlight.current; inFlight.current = null; old?.cancel(); good.current = undefined; releaseFocus(); };
  }, [scope, run, releaseFocus]);
  useLayoutEffect(() => {
    if (result.scope !== scope || result.pending || !focus.current) return;
    const denied = result.phase === "error" && result.failedAgain && classifyAccountReadFailure(result.error) !== "transient" && !reloadRef.current;
    if ((result.restored || denied) && focus.current.mayRestore()) restoredRef.current?.focus({preventScroll:true});
    releaseFocus();
  }, [result, scope, releaseFocus]);
  const reload = useCallback(() => { const identity = alive.current; if (identity?.scope === scope) void run(identity, true); }, [scope, run]);
  const revalidate = useCallback(() => { const identity = alive.current; if (identity?.scope === scope) void run(identity, false); }, [scope, run]);
  useEffect(() => {
    const resumed = () => { if (document.visibilityState === "visible") revalidate(); };
    document.addEventListener("visibilitychange", resumed);
    return () => document.removeEventListener("visibilitychange", resumed);
  }, [revalidate]);
  // No render, even before effect cleanup, may show the previous scope's state.
  const {phase,data,error,pending,failedAgain,restored,lastGood,lastGoodAt} = result.scope === scope ? result : blank<T>(scope);
  return {phase,data,error,pending,failedAgain,restored,lastGood,lastGoodAt,reload,revalidate,reloadRef,restoredRef};
}
