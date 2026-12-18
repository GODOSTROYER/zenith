import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BillingSummaryCard, Receipts, SpendingAlerts } from "@/app/(product)/usage/billing/billing-client";

describe("redesign billing stays disabled", () => {
  it("shows explicit unavailability without example card, invoice, settings or outbound actions", () => {
    const html = renderToStaticMarkup(<><BillingSummaryCard /><Receipts /><SpendingAlerts /></>);
    expect(html).toContain("Not enabled");
    expect(html).toContain("Invoice access");
    expect(html).toContain("environment");
    expect(html).not.toMatch(/data-stub-id|<button|<form|<input|<a |4242|checkout|Stripe|Email at/i);
  });
});
