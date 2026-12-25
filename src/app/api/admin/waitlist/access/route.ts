/**
 * Operator-only admission of one exact email, its revocation, and the record of
 * both. Authorization runs before the body is read, so a non-operator gets the
 * same refusal whatever address they name.
 */
import type { NextRequest } from "next/server";
import { ApiError, json } from "@/lib/server/errors";
import { waitlistConfig } from "@/lib/waitlist/config";
import { waitlistErrorResponse } from "@/lib/waitlist/errors";
import { readWaitlistJson, requireWaitlistOperator, sameOrigin } from "@/lib/waitlist/http";
import { waitlistRepository } from "@/lib/waitlist/repository";
import { waitlistAccessSchema } from "@/lib/waitlist/validation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    await requireWaitlistOperator(request);
    return json({ events: await (await waitlistRepository()).accessEvents({ limit: 20 }) });
  } catch (error) { return waitlistErrorResponse(error); }
}

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const user = await requireWaitlistOperator(request);
    sameOrigin(request);
    const parsed = waitlistAccessSchema.safeParse(await readWaitlistJson(request));
    if (!parsed.success) throw new ApiError("Enter one valid email address and choose whether to admit or revoke it.", 400);
    const { action, email, requestId } = parsed.data;
    const change = await (await waitlistRepository()).setAccess(action, email, user.id, requestId);
    const config = waitlistConfig();
    // Outside the invite-only profile the global switch and the existing-account
    // cutoff can still admit a revoked address, so say which rule is in force.
    return json({ ...change, inviteOnly: config.gateEnabled && config.inviteOnly });
  } catch (error) { return waitlistErrorResponse(error); }
}
