/** Small JSON helpers for the browser-only GitHub source routes (not a route module). */
import { NextResponse, type NextRequest } from "next/server";
import { GithubSourceError } from "@/lib/sources/github/types";
import { safeFailure } from "./admin";

const HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };
export function jsonResponse(body: unknown, init: { status?: number } = {}): NextResponse {
  return NextResponse.json(body, { status: init.status ?? 200, headers: HEADERS });
}
/** Exact content type, 2 KiB cap, no query beyond the named keys, strict object; anything else is invalid input. */
export async function readSmallJson(req: NextRequest, query: readonly string[] = []): Promise<Record<string, unknown>> {
  if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") throw new GithubSourceError("invalid");
  if (JSON.stringify([...req.nextUrl.searchParams.keys()]) !== JSON.stringify(query)) throw new GithubSourceError("invalid");
  const text = await req.text();
  if (text.length > 2048) throw new GithubSourceError("invalid");
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new GithubSourceError("invalid"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new GithubSourceError("invalid");
  return value as Record<string, unknown>;
}
export function onlyKeys(value: Record<string, unknown>, allowed: readonly string[]): void {
  if (Object.keys(value).some(key => !allowed.includes(key))) throw new GithubSourceError("invalid");
}

const FAILURE_STATUS = { not_found: 404, no_access: 403, rate_limited: 429, too_large: 413, empty: 409 } as const;
/**
 * The HTTP answer for a readable GitHub provider failure (404 not found, 403 no access, 429 rate
 * limited with Retry-After, 413 too large); anything else goes through the shared opaque mapping.
 * Only the server-composed text is sent: never a provider body, header value or credential.
 */
/** Machine-readable `error.code` for the Source page classifier (`source-errors.ts`). */
export const GITHUB_FAILURE_CODE = { not_found: "repo_not_found", no_access: "repo_private", rate_limited: "rate_limited", too_large: "repo_too_large", empty: "repo_empty" } as const;
export function githubErrorResponse(error: unknown): NextResponse {
  if (error instanceof GithubSourceError && error.failure && error.detail) {
    const { reason, retryAfterSeconds } = error.failure;
    const out = jsonResponse({ error: { code: GITHUB_FAILURE_CODE[reason], message: error.detail, reason, ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}) } }, { status: FAILURE_STATUS[reason] });
    if (reason === "rate_limited") out.headers.set("retry-after", String(retryAfterSeconds ?? 60));
    return out;
  }
  // GitHub could not be reached or answered unusably: same 503 and opaque text as before, plus a code.
  if (error instanceof GithubSourceError && error.code === "unavailable" && !error.failure)
    return jsonResponse({ error: { code: "github_unavailable", message: error.detail ?? error.message } }, { status: 503 });
  return safeFailure(error);
}
