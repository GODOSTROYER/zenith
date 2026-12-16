/**
 * Client helpers for the first-service flow (04, 04b). Thin over the action
 * spine: one call, one outcome the screen can render inline next to its form
 * (the shared runner only toasts).
 */
import { ApiError, executeAction } from "./api";

export type InlineOutcome<T> =
  | { ok: true; summary: string; data: T }
  | { ok: false; message: string; fix?: string };

export async function runInline<T = unknown>(
  actionId: string,
  call: { input?: unknown; scope?: { projectId?: string; environmentId?: string }; idempotencyKey?: string }
): Promise<InlineOutcome<T>> {
  try {
    const result = await executeAction(actionId, call);
    if (!result.ok) return { ok: false, message: result.summary, fix: result.error };
    return { ok: true, summary: result.summary, data: (result.data ?? {}) as T };
  } catch (e) {
    if (e instanceof ApiError) return { ok: false, message: e.message, fix: e.fix };
    if (e instanceof Error) return { ok: false, message: e.message };
    return { ok: false, message: "Something went wrong.", fix: "Reload the page and try again." };
  }
}

/** djb2 — enough to key a request for idempotency, not a security hash. */
export function shortHash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
