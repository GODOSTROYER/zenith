/**
 * `POST /api/internal/spend-alert` - Amazon SNS delivers AWS Budgets alerts here (deploy/aws-guardrails).
 *
 * The caller proves itself with the AWS signature on the message, for a topic named in ZENITH_SPEND_ALERT_TOPIC_ARNS; there
 * is no other way in. A verified alert pauses new dispatch once. Any failure answers 5xx so SNS delivers it again.
 */
import type { NextRequest } from "next/server";
import { ApiError, errorResponse, json } from "@/lib/server/errors";
import { log } from "@/lib/log";
import { confirmSnsSubscription, SNS_BODY_BYTES, SnsRefusedError, SnsUnavailableError, verifySnsMessage } from "@/lib/env-lifetime/sns-message";
import { pauseForSpendAlert, spendAlertTopics } from "@/lib/env-lifetime/spend-stop";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 15;

async function boundedText(request: NextRequest): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) throw new SnsRefusedError("malformed");
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts).toString("utf8");
    size += value.byteLength;
    if (size > SNS_BODY_BYTES) { await reader.cancel().catch(() => undefined); throw new ApiError("The message is too large.", 413); }
    parts.push(value);
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const topicArns = spendAlertTopics();
    if (!topicArns.length) throw new ApiError("Spend alerts are not set up on this installation.", 503);
    const message = await verifySnsMessage(await boundedText(request), { topicArns, now: Date.now() });
    if (message.Type === "SubscriptionConfirmation") {
      await confirmSnsSubscription(message);
      log.info("spend alert subscription confirmed", { scope: "ops" });
      return json({ status: "subscribed" });
    }
    if (message.Type === "UnsubscribeConfirmation") {
      log.warn("spend alerts were unsubscribed; new alerts will not pause dispatch", { scope: "ops" });
      return json({ status: "ignored" });
    }
    const [{ platformDb }, { ensurePlatformCron }] = await Promise.all([import("@/lib/controlplane/db"), import("@/lib/server/cron")]);
    if (!(await ensurePlatformCron())) throw new ApiError("The platform control store is not configured, so dispatch cannot be paused.", 503);
    const { paused, state } = await pauseForSpendAlert(await platformDb(), message);
    const { opsRuntime } = await import("@/lib/ops/runtime");
    opsRuntime().maintenance.prime(state);
    if (paused) log.warn("new dispatch paused by an AWS spend alert", { scope: "ops", mode: state.mode });
    return json({ status: paused ? "paused" : "already_handled" });
  } catch (error) {
    if (error instanceof SnsRefusedError) {
      log.warn("spend alert refused", { scope: "ops", reason: error.reason });
      return errorResponse(new ApiError("The message was refused.", error.reason === "malformed" ? 400 : 403));
    }
    if (error instanceof SnsUnavailableError) return errorResponse(new ApiError("The message could not be checked. Deliver it again.", 503));
    return errorResponse(error);
  }
}
