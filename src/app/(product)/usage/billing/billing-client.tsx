import { Callout } from "@/components/ui/callout";
import { Chip } from "@/components/ui/chip";

/**
 * An explicit refusal, not a simulated card, invoice or setting. The redesign
 * does not read or write payment data until a billing policy and test access
 * are in place. Existing environment budgets and cost estimates are separate.
 */
export function BillingSummaryCard() {
  return (
    <section aria-label="Payment settings" className="rounded-card border border-line bg-bg2 p-5 sm:px-6 sm:py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[18px] font-semibold text-ink">Payments</h2>
        <Chip tone="neutral">Not enabled</Chip>
      </div>
      <p className="mt-2 text-[14px] leading-6 text-ink-mute">
        This dashboard cannot charge, add or replace cards. Monthly estimates below aren’t payments or invoices.
      </p>
    </section>
  );
}

export function SpendingAlerts() {
  return (
    <section aria-labelledby="spending-alerts">
      <h2 id="spending-alerts" className="border-b border-line pb-3 text-[18px] font-semibold text-ink">
        Spending alerts
      </h2>
      <p className="py-4 text-[14px] leading-6 text-ink-mute">
        Workspace spending alerts aren’t enabled. Manage limits in each environment’s budget settings.
      </p>
    </section>
  );
}

export function Receipts() {
  return (
    <section aria-labelledby="receipts">
      <h2 id="receipts" className="border-b border-line pb-3 text-[18px] font-semibold text-ink">
        Invoices
      </h2>
      <Callout className="mt-3" tone="info">
        Invoice access isn’t enabled on this dashboard. Estimates don’t count as issued invoices.
      </Callout>
    </section>
  );
}
