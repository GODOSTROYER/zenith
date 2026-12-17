/**
 * Usage & billing (42 s1) — pure helpers over the real billing read
 * (`billingView()`, managed mode only) and the billing stubs' shapes.
 * No React, no store, browser-safe.
 *
 * Plan invoices and the infrastructure estimate stay separate (map Open
 * question 2): nothing here adds estimates to a payment.
 */
import type { BillingView } from "@/lib/billing/service";
import type { PaymentMethod, SpendingAlert } from "@/lib/stubs/billing";

/** The slice of `billingView()` this screen reads (serialisable, passed to the client). */
export interface BillingSummary {
  mode: "managed";
  planName: string;
  account: { status: "active" | "past_due" | "suspended"; suspensionReason?: "nonpayment" | "operator"; pastDueSince?: string; suspendedAt?: string } | null;
  invoices: ReceiptSource[];
  currentPeriodEstimate?: BillingView["currentPeriodEstimate"];
  whatSuspensionMeans: string;
}

export interface ReceiptSource {
  id: string;
  /** "2026-11" */
  period: string;
  status: "draft" | "open" | "paid" | "failed" | "void" | "no_charge";
  subtotalCents: number;
  currency: string;
  dueAt?: string;
  paidAt?: string;
}

/** The serialisable slice of the real read model (managed mode). */
export function billingSummaryOf(view: Pick<BillingView, "plan" | "account" | "invoices" | "whatSuspensionMeans" | "currentPeriodEstimate">): BillingSummary {
  const a = view.account;
  return {
    mode: "managed",
    planName: view.plan.name,
    account: a
      ? {
          status: a.status,
          ...(a.suspensionReason ? { suspensionReason: a.suspensionReason } : {}),
          ...(a.pastDueSince ? { pastDueSince: String(a.pastDueSince) } : {}),
          ...(a.suspendedAt ? { suspendedAt: String(a.suspendedAt) } : {}),
        }
      : null,
    invoices: view.invoices.map((i) => ({
      id: i.id,
      period: i.period,
      status: i.status,
      subtotalCents: i.subtotalCents,
      currency: i.currency,
      ...(i.dueAt ? { dueAt: String(i.dueAt) } : {}),
      ...(i.paidAt ? { paidAt: String(i.paidAt) } : {}),
    })),
    ...(view.currentPeriodEstimate ? { currentPeriodEstimate: view.currentPeriodEstimate } : {}),
    whatSuspensionMeans: view.whatSuspensionMeans,
  };
}

/** What the page knows about billing: on, off, or the read failed. */
export type BillingState = BillingSummary | { mode: "disabled" } | { mode: "error"; message: string };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11" → "November 2026"; anything else is returned as is. */
export function periodLabel(period: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  if (!m) return period;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${month} ${m[1]}` : period;
}

/** "2027-01-01" or an ISO timestamp → "1 Jan 2027" (UTC, as invoices are dated). */
export function shortDate(iso: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getUTCDate()} ${SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Exact money from integer cents: 10100 → "$101.00". Non-USD currencies keep their code. */
export function formatCents(cents: number, currency = "usd"): string {
  if (!Number.isFinite(cents)) return "—";
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const body = `${whole}.${String(abs % 100).padStart(2, "0")}`;
  const sign = cents < 0 ? "−" : "";
  return currency.toLowerCase() === "usd" ? `${sign}$${body}` : `${sign}${body} ${currency.toUpperCase()}`;
}

/** 42 crumb after the workspace name: the real plan, or why there is none. */
export function planCrumb(state: BillingState): string {
  if (state.mode === "managed") return `${state.planName} plan`;
  if (state.mode === "disabled") return "Billing not enabled";
  return "Plan unavailable";
}

export type ReceiptTone = "ok" | "warn" | "err" | "idle";

export const RECEIPT_STATUS: Record<ReceiptSource["status"], { word: string; tone: ReceiptTone }> = {
  paid: { word: "Paid", tone: "ok" },
  open: { word: "Due", tone: "warn" },
  draft: { word: "Draft", tone: "idle" },
  failed: { word: "Payment failed", tone: "err" },
  void: { word: "Void", tone: "idle" },
  no_charge: { word: "No charge", tone: "idle" },
};

export interface ReceiptRow {
  id: string;
  title: string;
  statusWord: string;
  tone: ReceiptTone;
  amount: string;
  /** "Paid 1 Dec 2026" / "Due 1 Jan 2027" when known */
  when?: string;
}

/** Real invoices → receipt rows, newest period first. */
export function receiptRows(invoices: readonly ReceiptSource[]): ReceiptRow[] {
  return [...invoices]
    .sort((a, b) => b.period.localeCompare(a.period))
    .map((i) => {
      const s = RECEIPT_STATUS[i.status] ?? { word: i.status, tone: "idle" as const };
      const when = i.paidAt ? `Paid ${shortDate(i.paidAt)}` : i.dueAt && i.status === "open" ? `Due ${shortDate(i.dueAt)}` : undefined;
      return { id: i.id, title: periodLabel(i.period), statusWord: s.word, tone: s.tone, amount: formatCents(i.subtotalCents, i.currency), ...(when ? { when } : {}) };
    });
}

const BRAND: Record<PaymentMethod["brand"], string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", other: "Card" };

/** "Visa •••• 4242" */
export function cardLabel(pm: PaymentMethod): string {
  return `${BRAND[pm.brand]} •••• ${pm.last4}`;
}

/** "Expires 06/29" */
export function cardExpiry(pm: Pick<PaymentMethod, "expMonth" | "expYear">): string {
  return `Expires ${String(pm.expMonth).padStart(2, "0")}/${String(pm.expYear % 100).padStart(2, "0")}`;
}

/** "$125" */
export function alertLimit(alert: Pick<SpendingAlert, "limitUsd">): string {
  return `$${Math.round(alert.limitUsd).toLocaleString("en-US")}`;
}

/** "Email at 80% of $125" */
export function alertSummary(alert: SpendingAlert): string {
  const channel = alert.channel === "email" ? "Email" : "Notify";
  return `${channel} at ${alert.thresholdPct}% of ${alertLimit(alert)}`;
}

/** Validates the alert editor's fields; returns a sentence to show, or null when the input is usable. */
export function alertInputError(limit: string, pct: string): string | null {
  const l = Number(limit);
  const p = Number(pct);
  if (!limit.trim() || !Number.isFinite(l) || l <= 0) return "Enter a monthly limit above $0.";
  if (!pct.trim() || !Number.isInteger(p) || p < 1 || p > 100) return "Enter a whole percent from 1 to 100.";
  return null;
}

/** The earliest issued, unpaid invoice has priority over an unissued estimate. */
export type NextPaymentView =
  | { kind: "open"; period: string; amountCents: number; currency: string; dueAt?: string }
  | { kind: "estimate"; period: string; amountCents: number; currency: string }
  | { kind: "unavailable"; message: string };

export function nextPaymentView(state: BillingState): NextPaymentView {
  if (state.mode === "disabled") return { kind: "unavailable", message: "Billing isn’t enabled. Nothing is charged here." };
  if (state.mode === "error") return { kind: "unavailable", message: state.message };
  const outstanding = state.invoices
    .filter((i) => i.status === "open" && i.subtotalCents > 0)
    .sort((a, b) => {
      const due = (i: ReceiptSource) => i.dueAt && Number.isFinite(Date.parse(i.dueAt)) ? Date.parse(i.dueAt) : Number.MAX_SAFE_INTEGER;
      return due(a) - due(b) || a.period.localeCompare(b.period);
    })[0];
  if (outstanding) return {
    kind: "open", period: outstanding.period, amountCents: outstanding.subtotalCents, currency: outstanding.currency,
    ...(outstanding.dueAt ? { dueAt: outstanding.dueAt } : {}),
  };
  return state.currentPeriodEstimate
    ? { kind: "estimate", ...state.currentPeriodEstimate }
    : { kind: "unavailable", message: "No open invoice. No catalog estimate is available for this account." };
}

export interface StandingBanner {
  tone: "warn" | "err";
  title: string;
  body: string;
}

/** The real past-due / suspended banner from the billing account's standing; null when in good standing. */
export function standingBanner(state: BillingState): StandingBanner | null {
  if (state.mode !== "managed" || !state.account) return null;
  const a = state.account;
  if (a.status === "past_due")
    return {
      tone: "warn",
      title: a.pastDueSince ? `Payment overdue since ${shortDate(a.pastDueSince)}` : "Payment overdue",
      body: `An invoice is unpaid. If it stays unpaid the workspace is suspended. ${state.whatSuspensionMeans}`,
    };
  if (a.status === "suspended")
    return {
      tone: "err",
      title: a.suspensionReason === "operator" ? "Workspace suspended by the operator" : "Workspace suspended for an unpaid invoice",
      body: state.whatSuspensionMeans,
    };
  return null;
}
