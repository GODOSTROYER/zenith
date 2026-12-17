/**
 * Billing stubs — slice S1 (42 Usage & billing).
 *
 * Billing is disabled by default (`ZENITH_BILLING` unset) and charging is test
 * mode only (docs/LIMITATIONS.md). The plan, invoices and receipts list exist in
 * managed mode (`billingView`); a forecast of the next payment, a stored card,
 * a workspace spending alert and a member-readable invoice detail do not.
 */
import { readStub, writeStub } from "./define";
import { EXAMPLE_NOW } from "./example";

export interface NextPayment {
  amountCents: number;
  currency: "usd";
  /** ISO date the charge is due ("1 Jan 2027") */
  dueAt: string;
  /** "Subscription and usage" — the screen words it with the real plan name when there is one */
  description: string;
  /** "invoice" = an issued, unpaid invoice; "forecast" = priced from usage so far this period */
  basis: "invoice" | "forecast";
  /** true until the period closes — the amount can still change */
  provisional: boolean;
}

export interface PaymentMethod {
  brand: "visa" | "mastercard" | "amex" | "other";
  last4: string;
  expMonth: number;
  expYear: number;
}

export interface SpendingAlert {
  enabled: boolean;
  /** workspace monthly limit in USD ("$125") */
  limitUsd: number;
  /** notify when the estimate reaches this percent of the limit ("Email at 80% of $125") */
  thresholdPct: number;
  channel: "email" | "in_product";
}

export interface InvoiceLine {
  description: string;
  amountCents: number;
}

export interface InvoiceDetail {
  id: string;
  /** "2026-11" */
  period: string;
  /** "November 2026" */
  periodLabel: string;
  status: "draft" | "open" | "paid" | "void" | "uncollectible";
  lines: InvoiceLine[];
  subtotalCents: number;
  paidAt?: string;
  /** provider-hosted receipt (Stripe), when one exists */
  hostedInvoiceUrl?: string;
}

const nextPayment = readStub(
  {
    id: "billing.nextPayment",
    kind: "read",
    summary:
      "Return the next charge for the workspace: the open invoice when one is issued, otherwise a provisional forecast priced from this period's usage (`aggregateUsage` + `priceInvoice`). Amount, currency, due date, a one-line description and whether it can still change. Plan invoices only — never the infrastructure estimate.",
    screens: ["42"],
    replaceWith: "src/lib/billing/service.ts billingView() + src/lib/billing/invoice.ts priceInvoice()",
    label: "Example payment — charging isn't live on this installation",
  },
  (_workspaceId: string, opts: { now?: string } = {}): NextPayment => {
    const now = new Date(opts.now ?? EXAMPLE_NOW);
    const due = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    return {
      amountCents: 10100,
      currency: "usd",
      dueAt: due.toISOString().slice(0, 10),
      description: "Subscription and usage",
      basis: "forecast",
      provisional: true,
    };
  }
);

const paymentMethod = readStub(
  {
    id: "billing.paymentMethod",
    kind: "read",
    summary:
      "Read the workspace's default payment method from the billing provider (Stripe customer default PM): brand, last four digits, expiry. Null when none is stored. Card data never touches Zenith's store.",
    screens: ["42"],
    replaceWith: "src/lib/billing/stripe.ts (test-mode invoicing only today)",
    label: "No card is stored — charging isn't live on this installation",
  },
  (_workspaceId: string): PaymentMethod | null => ({ brand: "visa", last4: "4242", expMonth: 6, expYear: 2029 })
);

const replaceCard = writeStub<[workspaceId: string, opts: { returnTo: string }]>({
  id: "billing.replaceCard",
  kind: "write",
  summary:
    "Start a billing-provider setup session for a new card and return its hosted URL ({ checkoutUrl }); the provider redirects back to `returnTo`. Admin only. Needs live charging.",
  screens: ["42"],
  replaceWith: "none — Stripe setup session beside src/lib/billing/stripe.ts",
  label: "Payments aren't enabled yet",
});

const spendingAlert = readStub(
  {
    id: "billing.spendingAlert",
    kind: "read",
    summary:
      "Read the workspace-level monthly spending limit: limit in USD, threshold percent that notifies, channel, on/off. Today only per-environment budgets exist (`policies.budgetUsdMonthly`, `budget_exceeded` alert fires on exceed).",
    screens: ["42"],
    replaceWith: "env.setBudget (src/lib/actions/defs/env.ts) + alert kind budget_exceeded (src/lib/alerts)",
    label: "Example alert — budgets are set per environment today",
  },
  (_workspaceId: string): SpendingAlert => ({ enabled: true, limitUsd: 125, thresholdPct: 80, channel: "email" })
);

const setSpendingAlert = writeStub<[workspaceId: string, alert: SpendingAlert]>({
  id: "billing.setSpendingAlert",
  kind: "write",
  summary:
    "Save the workspace spending alert (limit, threshold percent, channel, enabled) and evaluate it against the workspace estimate on the alert timer. Admin only; email needs SMTP configured.",
  screens: ["42"],
  replaceWith: "env.setBudget per environment (src/lib/actions/defs/env.ts)",
  label: "Workspace spending alerts aren't available yet — set a budget on each environment",
});

const invoice = readStub(
  {
    id: "billing.invoice",
    kind: "read",
    summary:
      "Member-readable detail of one receipt/invoice: period, status, line items (plan base + metered usage), subtotal, paid date and the provider-hosted receipt URL. Today only the operator route can read invoices.",
    screens: ["42"],
    replaceWith: "src/lib/billing/store.ts getInvoice (GET /api/admin/billing/invoices is operator-only)",
    label: "Example receipt — receipt details aren't available yet",
  },
  (_workspaceId: string, invoiceId: string, opts: { planName?: string } = {}): InvoiceDetail => {
    const october = /10$|oct/i.test(invoiceId);
    const plan = opts.planName ? `${opts.planName} plan` : "Plan";
    return {
      id: invoiceId,
      period: october ? "2026-10" : "2026-11",
      periodLabel: october ? "October 2026" : "November 2026",
      status: "paid",
      lines: october
        ? [{ description: plan, amountCents: 4900 }, { description: "Usage", amountCents: 3000 }]
        : [{ description: plan, amountCents: 4900 }, { description: "Usage", amountCents: 3600 }],
      subtotalCents: october ? 7900 : 8500,
      paidAt: october ? "2026-11-01T08:00:00.000Z" : "2026-12-01T08:00:00.000Z",
    };
  }
);

export const billing = { nextPayment, paymentMethod, replaceCard, spendingAlert, setSpendingAlert, invoice } as const;
