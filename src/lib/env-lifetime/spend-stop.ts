/**
 * Pause new dispatch when a spend alert arrives.
 *
 * This is a tripwire, not a hard cap: AWS billing data is hours behind real use, so spend continues before the alert and
 * whatever is already running keeps costing money afterwards. It starts nothing, stops nothing in AWS and deletes nothing.
 */
import { repos } from "@/lib/controlplane/db";
import { ControlStoreError } from "@/lib/controlplane/db/errors";
import { digest } from "@/lib/controlplane/digest";
import type { Sql } from "@/lib/controlplane/types";
import type { MaintenanceState } from "@/lib/ops/maintenance";
import { getMaintenance, setMaintenance } from "@/lib/ops/store";
import type { SnsMessage } from "./sns-message";

export const SPEND_STOP_SCOPE = "system:spend-stop";
export const SPEND_STOP_ACTOR = "system:spend-alert";
/** Longer than a signed message stays acceptable, so a repeat is always recognised. */
const REMEMBER_MS = 24 * 60 * 60_000;

/** ZENITH_SPEND_ALERT_TOPIC_ARNS, comma separated. Empty means the endpoint is off. */
export const spendAlertTopics = (value = process.env.ZENITH_SPEND_ALERT_TOPIC_ARNS): string[] =>
  (value ?? "").split(",").map((v) => v.trim()).filter(Boolean);

/**
 * Pause once per alert. The alert is remembered in the same transaction as the pause, so a repeat never pauses again after
 * an operator resumed, and a failure leaves the alert unhandled for the next delivery. A stricter read-only mode stays.
 */
export async function pauseForSpendAlert(sql: Sql, alert: Pick<SnsMessage, "MessageId" | "TopicArn" | "Timestamp">): Promise<{ paused: boolean; state: MaintenanceState }> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await sql.tx(async (tx) => {
        const claim = await repos.idempotency.reserve(tx, { workspaceId: SPEND_STOP_SCOPE, key: digest([alert.TopicArn, alert.MessageId]), requestHash: digest([alert.TopicArn, alert.MessageId, alert.Timestamp]), ttlMs: REMEMBER_MS });
        const current = await getMaintenance(tx);
        if (claim.state === "replay") return { paused: false, state: current };
        const before = current.mode === "off" || !current.reason ? "" : ` Already set: ${current.reason}`;
        const state = await setMaintenance(tx, {
          mode: current.mode === "read_only" ? "read_only" : "dispatch_paused",
          reason: `AWS spend alert received (${alert.Timestamp}). Check spend before resuming.${before}`.slice(0, 300),
          actor: SPEND_STOP_ACTOR, expectedVersion: current.version,
        });
        return { paused: true, state };
      });
    } catch (error) {
      if (attempt < 4 && error instanceof ControlStoreError && error.code === "conflict") continue; // an operator changed the mode meanwhile
      throw error;
    }
  }
}
