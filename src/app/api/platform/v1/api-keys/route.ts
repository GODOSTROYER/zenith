/**
 * GET  /api/platform/v1/api-keys          your own API keys in the active workspace (any member, browser session)
 * GET  /api/platform/v1/api-keys?all=1    every key in the workspace (admin, browser session) — the "All keys" inventory
 * POST /api/platform/v1/api-keys          create a key; the response carries the secret exactly once
 *
 * Key management is a person's act in the web app: a key cannot mint or list keys (assertBrowserSession refuses any
 * Authorization header), and a POST must come from the Zenith origin. Body:
 * `{ name: string, scopes: ("read"|"write"|"deploy")[], expiresInDays: 1..365 | null }`.
 */
import { z } from "zod";
import { createApiKey, listAllApiKeys, listOwnApiKeys, MAX_EXPIRY_DAYS } from "@/lib/api-keys/service";
import { assertBrowserSession } from "../_lib/browser";
import { parseWith, platformRoute, readJson } from "../_lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Body = z.object({
  name: z.string().trim().min(1).max(64),
  scopes: z.array(z.enum(["read", "write", "deploy"])).min(1).max(3),
  expiresInDays: z.number().int().min(1).max(MAX_EXPIRY_DAYS).nullable(),
}).strict();

export const GET = platformRoute(async (req) => {
  const caller = await assertBrowserSession(req, { mutation: false });
  const person = { id: caller.principal.id, name: caller.principal.name };
  if (req.nextUrl.searchParams.get("all") === "1") return { body: await listAllApiKeys(caller.workspaceId, person) };
  return { body: await listOwnApiKeys(caller.workspaceId, person) };
});

export const POST = platformRoute(async (req) => {
  const caller = await assertBrowserSession(req);
  const body = parseWith(Body, await readJson(req));
  const created = await createApiKey({
    workspaceId: caller.workspaceId,
    owner: { id: caller.principal.id, name: caller.principal.name },
    name: body.name,
    scopes: body.scopes,
    expiresInDays: body.expiresInDays,
  });
  return { status: 201, body: created };
});
