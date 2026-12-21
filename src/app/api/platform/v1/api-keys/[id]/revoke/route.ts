/**
 * POST /api/platform/v1/api-keys/{id}/revoke   the owner revokes their key; a workspace admin revokes any key.
 * Effective on the next request that presents it (401). Browser session, Zenith origin.
 */
import { notFound } from "@/lib/capabilities/errors";
import { revokeApiKeyAs } from "@/lib/api-keys/service";
import { isApiKeyId } from "@/lib/api-keys/token";
import { assertBrowserSession } from "../../../_lib/browser";
import { platformRoute } from "../../../_lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const POST = platformRoute<{ id: string }>(async (req, { id }) => {
  const caller = await assertBrowserSession(req);
  if (!isApiKeyId(id)) throw notFound();
  return { body: await revokeApiKeyAs(caller.workspaceId, id, { id: caller.principal.id, name: caller.principal.name }) };
});
