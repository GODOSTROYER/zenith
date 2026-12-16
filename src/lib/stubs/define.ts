/**
 * The stub contract — PLAN.md §5.
 *
 * Everything the redesign draws that the backend does not provide is a typed
 * stub: a function with the signature the real endpoint will have, plus an
 * `info` record that says what the real thing must do, which screens need it,
 * the nearest real backend, and the honest sentence the UI shows meanwhile.
 *
 * - A **read stub** resolves (no artificial delay) to deterministic example
 *   data wrapped in `StubRead<T>`, `provenance: "example"`. Any region that
 *   renders it shows `ExampleDataChip` once.
 * - A **write stub** changes nothing and says so: it resolves to
 *   `StubUnavailable`, whose `message` is "<label>. Nothing was changed."
 *   Screens call it through `useStubAction`, which shows one shared notice.
 *
 * Browser-safe: no `node:` imports, no env, no store, no fetch. Replacing a
 * stub with the real thing means deleting it from `src/lib/stubs/<domain>.ts`
 * and its line in the ledger (`npm run redesign:stubs`).
 */

export interface StubInfo {
  /** `domain.verb`, e.g. "metrics.series" */
  id: `${string}.${string}`;
  kind: "read" | "write";
  /** what the real thing has to do — the backend backlog line */
  summary: string;
  /** design screen numbers, e.g. ["10", "27", "62"] */
  screens: string[];
  /** nearest real backend: path, route or action */
  replaceWith: string;
  /** the honest, user-facing text shown while it is a stub */
  label: string;
}

export interface StubRead<T> {
  data: T;
  provenance: "example";
  stubId: string;
}

export interface StubUnavailable {
  ok: false;
  reason: "not_available";
  stubId: string;
  message: string;
}

export type ReadStub<A extends unknown[], T> = ((...args: A) => Promise<StubRead<T>>) & { readonly info: StubInfo };
export type WriteStub<A extends unknown[]> = ((...args: A) => Promise<StubUnavailable>) & { readonly info: StubInfo };

/* eslint-disable @typescript-eslint/no-explicit-any -- the widest stub types, for registries and hooks */
export type AnyReadStub = ReadStub<any[], unknown>;
export type AnyWriteStub = WriteStub<any[]>;
/* eslint-enable @typescript-eslint/no-explicit-any */
export type AnyStub = AnyReadStub | AnyWriteStub;

/** The data type a read stub resolves to. */
export type StubData<S> = S extends ReadStub<infer _A, infer T> ? T : never;

/** "<label>. Nothing was changed." — the one sentence every write stub answers with. */
export function unavailableMessage(label: string): string {
  const sentence = label.trim();
  return `${/[.!?]$/.test(sentence) ? sentence : `${sentence}.`} Nothing was changed.`;
}

export function isStubUnavailable(value: unknown): value is StubUnavailable {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as StubUnavailable).ok === false &&
    (value as StubUnavailable).reason === "not_available"
  );
}

/** A read stub: same arguments, same example data, resolved without delay. */
export function readStub<A extends unknown[], T>(
  info: StubInfo,
  example: (...args: A) => T
): ((...args: A) => Promise<StubRead<T>>) & { info: StubInfo } {
  const frozen = Object.freeze({ ...info, screens: [...info.screens] });
  const fn = (...args: A): Promise<StubRead<T>> =>
    Promise.resolve({ data: example(...args), provenance: "example" as const, stubId: frozen.id });
  return Object.assign(fn, { info: frozen });
}

/** A write stub: changes nothing, resolves to `StubUnavailable`. */
export function writeStub<A extends unknown[]>(
  info: StubInfo
): ((...args: A) => Promise<StubUnavailable>) & { info: StubInfo } {
  const frozen = Object.freeze({ ...info, screens: [...info.screens] });
  const answer: StubUnavailable = Object.freeze({
    ok: false as const,
    reason: "not_available" as const,
    stubId: frozen.id,
    message: unavailableMessage(frozen.label),
  });
  const fn = (..._args: A): Promise<StubUnavailable> => Promise.resolve({ ...answer });
  return Object.assign(fn, { info: frozen });
}
