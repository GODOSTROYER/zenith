import { isAbsolute } from "node:path";
import { ApiError } from "@/lib/server/errors";
import { route } from "@/lib/server/request";
import { githubAppConfig } from "@/lib/sources/github/app";
import { isBackpressureError, clampRetryAfter } from "@/lib/ops/errors";
import { browserCaller, freshBrowserAdmin } from "../_lib/admin";
import { jsonResponse } from "../_lib/json";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const subject = (v: string | null): v is string => !!v && /^[A-Za-z0-9_-]{1,100}$/.test(v);
function safeFailure(error: unknown) {
  const status = error instanceof ApiError ? error.status : isBackpressureError(error) ? error.status : 503;
  const out = jsonResponse({ error: { message: "GitHub import setup could not be checked for this workspace." } }, { status });
  if (isBackpressureError(error)) out.headers.set("retry-after", String(clampRetryAfter(error.retryAfterSec)));
  return out;
}

/** Configuration declaration only: no key file, binding, repo, provider, install or project is read/changed. */
export const GET = route({ storedRecordReadOnly: true, existingMembershipRead: true, workspaceRole: "admin", errorResponse: safeFailure }, async req => {
  const q = req.nextUrl.searchParams, workspace = q.get("workspace"), principal = q.get("principal");
  if ([...q.keys()].some(k => !["workspace", "principal"].includes(k) || q.getAll(k).length !== 1) ||
      !subject(workspace) || !subject(principal)) throw new ApiError("Invalid selection.", 400);
  const caller = await browserCaller(req, false);
  if (req.signal.aborted || caller.principal.kind !== "user" || caller.workspaceId !== workspace || caller.principal.id !== principal)
    throw new ApiError("Unavailable selection.", 403);

  let appConfigured = false;
  try {
    const declared = githubAppConfig();
    // Declared file paths are NOT a proof those files/keys work or that any repository was granted.
    appConfigured = !!declared?.clientId && /^[a-z0-9._-]{1,100}$/i.test(declared.clientId) &&
      !!declared.clientSecretFile && isAbsolute(declared.clientSecretFile);
  } catch { /* Malformed or absent configuration behaves the same; never echo secret locations. */ }
  await freshBrowserAdmin(req, caller, false);
  req.signal.throwIfAborted();
  return jsonResponse({ workspaceId: workspace, principalId: principal, appConfigured });
});
