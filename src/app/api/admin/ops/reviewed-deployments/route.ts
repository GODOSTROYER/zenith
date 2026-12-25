/**
 * `GET|POST|PUT /api/admin/ops/reviewed-deployments` - reviewed deployment reservations and their beta limits.
 *
 * Platform operators only; writes are same-origin with step-up, like the other operator routes.
 *
 *   GET [?workspaceId=ID] [&open=1]              newest reservations (bounded) and the current limits
 *   POST { workspaceId, deploymentId, note }     release a reservation that nobody can confirm, or that never started
 *   PUT  { max_...?, hold_ttl_seconds?, expectedVersion }   change limits; new reservations use them at once
 */
import type { NextRequest } from "next/server";
import { log } from "@/lib/log";
import { requireOpsOperator } from "@/lib/ops/operator";
import { changeLimits, LimitsBody, listReservations, ReleaseBody, releaseReservation } from "@/lib/ops/reviewed-deployments";
import { ApiError, errorResponse, json } from "@/lib/server/errors";
import { readWaitlistJson } from "@/lib/waitlist/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    await requireOpsOperator(request, false);
    const params = request.nextUrl.searchParams, workspaceId = params.get("workspaceId") ?? undefined;
    if (workspaceId !== undefined && !/^[A-Za-z0-9_.:-]{1,160}$/.test(workspaceId)) throw new ApiError("workspaceId is invalid.", 400);
    return json(await listReservations({ ...(workspaceId ? { workspaceId } : {}), open: params.get("open") === "1", limit: 100 }));
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const operator = await requireOpsOperator(request, true);
    const parsed = ReleaseBody.safeParse(await readWaitlistJson(request));
    if (!parsed.success) throw new ApiError("Name the workspace, the deployment and a note of 3 to 160 characters.", 400);
    const reservation = await releaseReservation(parsed.data, operator.id);
    log.info("deployment reservation released by an operator", { scope: "ops", workspaceId: reservation.workspaceId, deploymentId: reservation.deploymentId, actor: operator.id });
    return json({ reservation });
  } catch (error) { return errorResponse(error); }
}

export async function PUT(request: NextRequest): Promise<Response> {
  try {
    const operator = await requireOpsOperator(request, true);
    const parsed = LimitsBody.safeParse(await readWaitlistJson(request));
    if (!parsed.success) throw new ApiError("The limits are invalid. Send whole numbers and the version you read.", 400);
    const limits = await changeLimits(parsed.data, operator.id);
    log.info("deployment reservation limits changed", { scope: "ops", version: limits.version, actor: operator.id });
    return json({ limits });
  } catch (error) { return errorResponse(error); }
}
