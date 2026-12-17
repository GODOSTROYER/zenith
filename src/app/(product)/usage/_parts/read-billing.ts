import { billingConfigFromEnv } from "@/lib/billing/config";
import { billingSummaryOf, type BillingState } from "@/lib/view/workspace-home-billing";

/**
 * The real billing read, as `GET /api/platform/v1/billing` does it (any member
 * may read): `{ mode: "disabled" }` without touching the platform database
 * unless `ZENITH_BILLING=managed`, else `billingView()` for this workspace. A
 * failed read becomes `{ mode: "error" }` so the page can say so instead of
 * guessing a plan.
 */
export async function readBilling(workspaceId: string): Promise<BillingState> {
  if (billingConfigFromEnv().mode !== "managed") return { mode: "disabled" };
  try {
    const [{ platformDb }, { billingView }] = await Promise.all([import("@/lib/controlplane/db"), import("@/lib/billing/service")]);
    return billingSummaryOf(await billingView(await platformDb(), workspaceId, new Date()));
  } catch (err) {
    console.error("usage/billing: billing read failed", err);
    return { mode: "error", message: "Billing details couldn't be loaded." };
  }
}
