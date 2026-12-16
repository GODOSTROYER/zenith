"use client";
/**
 * The stub-backed and interactive parts of 42 s1: the summary card (next
 * payment + payment method), the spending alert and its editor, and the
 * receipts list with its detail dialog.
 *
 * Example data (stubs) is labelled once per region with `ExampleDataChip`;
 * write stubs go through `useStubAction`, whose one notice says nothing was
 * changed. Billing is readable by every member; changing the card or the alert
 * is for admins only (disabled with the reason for everyone else).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CreditCard, FileText, LineChart, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { ListRow } from "@/components/ui/list-row";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { ToggleRow } from "@/components/ui/toggle-row";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { useStubAction, useStubRead } from "@/components/screens/use-stub";
import { useShellOptional } from "@/components/shell/shell-context";
import { billing, type SpendingAlert } from "@/lib/stubs/billing";
import {
  alertInputError,
  alertLimit,
  alertSummary,
  cardExpiry,
  cardLabel,
  formatCents,
  nextPaymentDescription,
  receiptRows,
  shortDate,
  type BillingState,
  type ReceiptRow,
} from "@/lib/view/workspace-home-billing";

/** Admin gate for billing changes; `reason` is the sentence a disabled control shows. */
function useBillingAdmin(): { admin: boolean; reason: string } {
  const shell = useShellOptional();
  const role = shell?.boot?.role;
  if (role === "admin") return { admin: true, reason: "" };
  if (!shell?.boot) return { admin: false, reason: "Checking your role…" };
  return { admin: false, reason: "Only workspace admins can change billing settings." };
}

/* --------------------------------- summary -------------------------------- */

export function BillingSummaryCard({
  workspaceId,
  planName,
  billingEnabled,
  now,
}: {
  workspaceId: string;
  /** the real plan name, null when billing is off or unreadable */
  planName: string | null;
  billingEnabled: boolean;
  /** stable ISO time from the server, for the example due date */
  now: string;
}) {
  const next = useStubRead(billing.nextPayment, workspaceId, { now });
  const card = useStubRead(billing.paymentMethod, workspaceId);
  const replace = useStubAction(billing.replaceCard);
  const { admin, reason } = useBillingAdmin();

  return (
    <section
      aria-label="Next payment and payment method"
      className="rounded-card border border-line bg-bg2 p-5 sm:px-6 sm:py-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <ExampleDataChip stubId={billing.nextPayment.info.id} label="Example payment and card — charging isn't live on this installation" />
        {!billingEnabled && <span className="text-[13px] text-ink-mute">Billing isn’t enabled here; nothing is metered or charged.</span>}
      </div>
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] md:gap-0">
        <div className="min-w-0 md:border-r md:border-line md:pr-6">
          <p className="text-[14px] text-ink-mute">Next payment</p>
          {next.data ? (
            <>
              <p className="mt-1.5 flex flex-wrap items-center gap-3">
                <span className="tnum text-[28px] font-semibold leading-tight tracking-[-0.02em] text-ink">
                  {formatCents(next.data.amountCents, next.data.currency)}
                </span>
                <Chip tone="neutral" icon={<span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-ink-mute" />}>
                  {shortDate(next.data.dueAt)}
                </Chip>
              </p>
              <p className="mt-1 text-[14px] text-ink-mute">{nextPaymentDescription(next.data, planName)}</p>
            </>
          ) : (
            <div className="mt-2 space-y-2">
              <Skeleton width="10rem" height={30} />
              <Skeleton width="12rem" />
            </div>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4 border-t border-line pt-5 md:flex-row md:items-center md:justify-between md:border-t-0 md:pl-6 md:pt-0">
          <div className="min-w-0">
            <p className="text-[14px] text-ink-mute">Payment method</p>
            {card.data === undefined ? (
              <div className="mt-2 space-y-2">
                <Skeleton width="9rem" height={22} />
                <Skeleton width="6rem" />
              </div>
            ) : card.data === null ? (
              <p className="mt-1.5 text-[15px] text-ink">No card on file</p>
            ) : (
              <>
                <p className="mt-1.5 flex items-center gap-2 text-[16px] font-semibold text-ink">
                  <CreditCard aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  {cardLabel(card.data)}
                </p>
                <p className="mt-1 text-[14px] text-ink-mute">{cardExpiry(card.data)}</p>
              </>
            )}
          </div>
          <Button
            variant="quiet"
            icon={<Pencil aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />}
            className="self-start md:self-center"
            disabled={!admin}
            disabledReason={reason}
            busy={replace.pending}
            onClick={() => void replace.run(workspaceId, { returnTo: "/usage/billing" })}
          >
            Replace card
          </Button>
        </div>
      </div>
    </section>
  );
}

/* ----------------------------- spending alerts ----------------------------- */

export function SpendingAlerts({ workspaceId }: { workspaceId: string }) {
  const read = useStubRead(billing.spendingAlert, workspaceId);
  const [open, setOpen] = useState(false);
  const alert = read.data;

  return (
    <section aria-labelledby="spending-alerts">
      <div className="flex min-h-8 items-center justify-between gap-3 border-b border-line pb-3">
        <h2 id="spending-alerts" className="text-[18px] font-semibold text-ink">
          Spending alerts
        </h2>
        <ExampleDataChip stubId={billing.spendingAlert.info.id} />
      </div>
      {alert ? (
        <ListRow
          leading={<LineChart aria-hidden="true" className="h-[18px] w-[18px] text-ink-mute" strokeWidth={1.6} />}
          title={alertLimit(alert)}
          subtitle={alertSummary(alert)}
          trailing={<span className="text-[15px] font-medium text-ink">{alert.enabled ? "On" : "Off"}</span>}
          onClick={() => setOpen(true)}
        />
      ) : (
        <div className="flex items-center gap-3 border-b border-line py-4">
          <Skeleton width={18} height={18} />
          <div className="space-y-1.5">
            <Skeleton width="4rem" />
            <Skeleton width="9rem" />
          </div>
        </div>
      )}
      <p className="mt-3 text-[13px] text-ink-mute">
        Budgets are checked per environment today; set one in each project’s environment settings.
      </p>
      {alert && <SpendingAlertDialog key={String(open)} open={open} onClose={() => setOpen(false)} workspaceId={workspaceId} alert={alert} />}
    </section>
  );
}

function SpendingAlertDialog({
  open,
  onClose,
  workspaceId,
  alert,
}: {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  alert: SpendingAlert;
}) {
  const save = useStubAction(billing.setSpendingAlert);
  const { admin, reason } = useBillingAdmin();
  const [limit, setLimit] = useState(String(alert.limitUsd));
  const [pct, setPct] = useState(String(alert.thresholdPct));
  const [enabled, setEnabled] = useState(alert.enabled);
  const [tried, setTried] = useState(false);
  const error = alertInputError(limit, pct);

  const submit = async () => {
    setTried(true);
    if (error) return;
    await save.run(workspaceId, { ...alert, limitUsd: Number(limit), thresholdPct: Number(pct), enabled });
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Spending alert"
      description="Get an email when this month’s estimate reaches part of a limit."
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!admin} disabledReason={reason} busy={save.pending} onClick={() => void submit()}>
            Save alert
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <ExampleDataChip stubId={billing.spendingAlert.info.id} />
        <Field label="Monthly limit" error={tried && error?.includes("limit") ? error : undefined}>
          <Input inputMode="decimal" prefix="$" value={limit} disabled={!admin} onChange={(e) => setLimit(e.target.value)} />
        </Field>
        <Field label="Email when the estimate reaches" error={tried && error?.includes("percent") ? error : undefined}>
          <Input inputMode="numeric" suffix="%" value={pct} disabled={!admin} onChange={(e) => setPct(e.target.value)} />
        </Field>
        <ToggleRow
          title="Alert on"
          checked={enabled}
          onChange={setEnabled}
          disabled={!admin}
          disabledReason={reason}
        />
        <p className="text-[13px] text-ink-mute">
          Workspace alerts aren’t available yet: saving changes nothing. Zenith checks a budget on each environment today.
        </p>
      </div>
    </Dialog>
  );
}

/* --------------------------------- receipts -------------------------------- */

export function Receipts({ workspaceId, billing: state }: { workspaceId: string; billing: BillingState }) {
  const router = useRouter();
  const [opened, setOpened] = useState<ReceiptRow>();
  const planName = state.mode === "managed" ? state.planName : undefined;

  let body;
  if (state.mode === "disabled") {
    body = <p className="py-4 text-[14px] text-ink-mute">No receipts — billing isn’t enabled on this installation.</p>;
  } else if (state.mode === "error") {
    body = (
      <div className="flex flex-wrap items-center justify-between gap-3 py-4">
        <p className="text-[14px] text-ink-mute">{state.message} Receipts may be missing.</p>
        <Button size="sm" onClick={() => router.refresh()}>
          Try again
        </Button>
      </div>
    );
  } else {
    const rows = receiptRows(state.invoices);
    body =
      rows.length === 0 ? (
        <p className="py-4 text-[14px] text-ink-mute">No receipts yet. The first one appears after a billing period closes.</p>
      ) : (
        <ul>
          {rows.map((r) => (
            <ListRow
              key={r.id}
              as="li"
              leading={<FileText aria-hidden="true" className="h-[18px] w-[18px] text-ink-mute" strokeWidth={1.6} />}
              title={r.title}
              subtitle={r.statusWord}
              trailing={<span className="tnum text-[15px] font-medium text-ink">{r.amount}</span>}
              onClick={() => setOpened(r)}
            />
          ))}
        </ul>
      );
  }

  return (
    <section aria-labelledby="receipts">
      <h2 id="receipts" className="border-b border-line pb-3 text-[18px] font-semibold text-ink">
        Receipts
      </h2>
      {body}
      {opened && (
        <ReceiptDialog workspaceId={workspaceId} receipt={opened} planName={planName} onClose={() => setOpened(undefined)} />
      )}
    </section>
  );
}

function ReceiptDialog({
  workspaceId,
  receipt,
  planName,
  onClose,
}: {
  workspaceId: string;
  receipt: ReceiptRow;
  planName: string | undefined;
  onClose: () => void;
}) {
  const detail = useStubRead(billing.invoice, workspaceId, receipt.id, planName ? { planName } : {});
  return (
    <Dialog open onClose={onClose} title={receipt.title} description="Receipt">
      <KeyValueList aria-label="Receipt">
        <KeyValueRow
          label="Status"
          value={<StatusBadge tone={receipt.tone}>{receipt.statusWord}</StatusBadge>}
        />
        <KeyValueRow label="Amount" value={receipt.amount} />
        {receipt.when && <KeyValueRow label="Date" value={receipt.when} />}
      </KeyValueList>
      <div className="mt-5 border-t border-line pt-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[15px] font-semibold text-ink">Line items</h3>
          <ExampleDataChip stubId={billing.invoice.info.id} />
        </div>
        {detail.data ? (
          <KeyValueList aria-label="Line items">
            {detail.data.lines.map((l) => (
              <KeyValueRow key={l.description} label={l.description} value={formatCents(l.amountCents)} />
            ))}
          </KeyValueList>
        ) : (
          <div className="space-y-2">
            <Skeleton />
            <Skeleton />
          </div>
        )}
      </div>
    </Dialog>
  );
}
