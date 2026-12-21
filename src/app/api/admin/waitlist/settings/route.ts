import type { NextRequest } from "next/server";
import { z } from "zod";
import { ApiError, errorResponse, json } from "@/lib/server/errors";
import { waitlistConfig } from "@/lib/waitlist/config";
import { readWaitlistJson, requireWaitlistOperator, sameOrigin } from "@/lib/waitlist/http";
import { waitlistRepository } from "@/lib/waitlist/repository";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Body = z.object({ open: z.boolean() }).strict();

/** `configurable` is false when server settings decide the answer and the switch would do nothing. */
function policy() {
  const config = waitlistConfig();
  return { configurable: config.gateEnabled && !config.inviteOnly, waitlistOn: config.gateEnabled };
}

export async function GET(request: NextRequest): Promise<Response> {
  try {
    await requireWaitlistOperator(request);
    const settings = await (await waitlistRepository()).settings();
    const { configurable, waitlistOn } = policy();
    return json({ configurable, waitlistOn: waitlistOn && !(configurable && settings.open), updatedAt: settings.updatedAt });
  } catch (error) { return errorResponse(error); }
}

export async function PUT(request: NextRequest): Promise<Response> {
  try {
    const user = await requireWaitlistOperator(request);
    sameOrigin(request);
    const parsed = Body.safeParse(await readWaitlistJson(request));
    if (!parsed.success) throw new ApiError("Choose whether the waitlist is on or off.", 400);
    if (!policy().configurable)
      throw new ApiError("The waitlist is controlled by this server's settings and can't be switched here.", 409);
    const settings = await (await waitlistRepository()).setOpen(parsed.data.open, user.id);
    return json({ configurable: true, waitlistOn: !settings.open, updatedAt: settings.updatedAt });
  } catch (error) { return errorResponse(error); }
}
