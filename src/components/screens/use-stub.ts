"use client";
/**
 * The two hooks screens use to call stubs (PLAN §5).
 *
 * - `useStubRead(stub, ...args)` resolves a read stub and re-runs when the
 *   arguments change (compared by their serialised value, so a fresh object
 *   literal each render does not refetch). While new arguments resolve, the
 *   previous data stays and `loading` is true. Render the result with
 *   `ExampleDataChip` once per region.
 * - `useStubAction(stub)` runs a write stub. It changes nothing; it shows ONE
 *   shared notice — "<label>. Nothing was changed." — replacing any earlier
 *   stub notice, in the neutral (info) tone, never success and never error,
 *   and hands back the `StubUnavailable` result.
 *
 * Pass a stable `now` (from state or a server prop) to time-aware stubs, never
 * a fresh `new Date()` each render — that would refetch on every render.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useToasts } from "@/components/ui/toast";
import type { ReadStub, StubUnavailable, WriteStub } from "@/lib/stubs/define";
import { stableKey } from "@/lib/stubs/example";

export interface StubReadState<T> {
  /** undefined until the first resolve; the previous result while new arguments load */
  data: T | undefined;
  loading: boolean;
  provenance: "example";
  stubId: string;
}

export function useStubRead<A extends unknown[], T>(stub: ReadStub<A, T>, ...args: A): StubReadState<T> {
  const key = stableKey(args);
  const latestArgs = useRef(args);
  latestArgs.current = args;
  const [resolved, setResolved] = useState<{ key: string; data: T }>();

  useEffect(() => {
    let live = true;
    void stub(...latestArgs.current).then((result) => {
      if (live) setResolved({ key, data: result.data });
    });
    return () => {
      live = false;
    };
  }, [stub, key]);

  const data = resolved?.data;
  const loading = resolved?.key !== key;
  const stubId = stub.info.id;
  return useMemo(() => ({ data, loading, provenance: "example" as const, stubId }), [data, loading, stubId]);
}

export interface StubActionState<A extends unknown[]> {
  run: (...args: A) => Promise<StubUnavailable>;
  pending: boolean;
  /** the last answer, for an inline note beside the control */
  last: StubUnavailable | undefined;
}

/** Id of the stub notice on screen, so a second stub action replaces it instead of stacking. */
let sharedNoticeId: string | undefined;

export function useStubAction<A extends unknown[]>(stub: WriteStub<A>): StubActionState<A> {
  const toasts = useToasts();
  const latestToasts = useRef(toasts);
  latestToasts.current = toasts;
  const [pending, setPending] = useState(false);
  const [last, setLast] = useState<StubUnavailable>();

  const run = useCallback(
    async (...args: A): Promise<StubUnavailable> => {
      setPending(true);
      try {
        const result = await stub(...args);
        const api = latestToasts.current;
        if (sharedNoticeId) api.dismiss(sharedNoticeId);
        sharedNoticeId = api.push({ title: result.message, kind: "info" }) || undefined;
        setLast(result);
        return result;
      } finally {
        setPending(false);
      }
    },
    [stub]
  );

  return useMemo(() => ({ run, pending, last }), [run, pending, last]);
}
