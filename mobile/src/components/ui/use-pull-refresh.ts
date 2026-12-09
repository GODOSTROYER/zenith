import { useEffect, useRef, useState } from "react";

/** Shortest time the spinner stays up once the user pulled — it never blinks. */
const MIN_VISIBLE_MS = 400;

/**
 * Pull-to-refresh state that is true only for a user-initiated pull — never for
 * a background poll or a focus refetch.
 *
 * `const pull = usePullRefresh(query.refetch)` →
 * `<FlatList refreshControl={<ListRefreshControl {...pull} />} />`.
 *
 * `busy` is optional: pass the query's `isRefetching` when `refetch` does not
 * return a promise, so the spinner waits for the fetch it started.
 */
export function usePullRefresh(refetch: () => unknown | Promise<unknown>, busy?: boolean): { refreshing: boolean; onRefresh: () => void } {
  const [pulled, setPulled] = useState(false);
  const [held, setHeld] = useState(false);
  const [pending, setPending] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const run = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  // The pull is over once the minimum time has passed and nothing it started is still running.
  useEffect(() => {
    if (pulled && !held && !pending && !busy) setPulled(false);
  }, [pulled, held, pending, busy]);

  const onRefresh = () => {
    const id = ++run.current;
    setPulled(true);
    setHeld(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (alive.current && run.current === id) setHeld(false);
    }, MIN_VISIBLE_MS);

    let result: unknown;
    try {
      result = refetch();
    } catch {
      result = undefined;
    }
    if (result && typeof (result as PromiseLike<unknown>).then === "function") {
      setPending(true);
      const settle = () => {
        if (alive.current && run.current === id) setPending(false);
      };
      (result as PromiseLike<unknown>).then(settle, settle);
    }
  };

  return { refreshing: pulled && (held || pending || !!busy), onRefresh };
}
