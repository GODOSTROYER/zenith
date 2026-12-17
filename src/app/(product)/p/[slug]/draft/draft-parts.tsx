"use client";
/**
 * Pieces of 48 Release draft: the pending-change row, the connections list,
 * the environment pill and a link styled as a button. Worker-local; see the
 * S4 report for what could move to the kit (ServiceRow, LinkButton).
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight, ChevronRight, Globe, Link2, Network } from "lucide-react";
import { ServiceMark } from "@/components/marks/service-mark";
import { EnvDot, envTone } from "@/components/screens/badges";
import { Chip } from "@/components/ui/chip";
import { StatusBadge } from "@/components/ui/status-badge";
import type { Environment } from "@/lib/domain/types";
import { cx } from "@/lib/format";
import {
  CONNECTION_STATUS_LABEL,
  rowMoney,
  type DraftConnection,
  type DraftRow,
} from "@/lib/view/plan-release-draft";

/* ------------------------------- link button ------------------------------ */

const LINK_BUTTON = {
  primary: "bg-signal text-on-signal font-semibold border border-transparent hover:bg-signal-strong",
  quiet: "bg-bg2 text-ink font-medium border border-control-line hover:bg-inset hover:border-line-strong",
} as const;

/** A navigation that looks like `Button` (md/lg) — a real link, so it opens in a new tab too. */
export function LinkButton({
  href,
  variant = "quiet",
  size = "md",
  icon,
  block,
  children,
}: {
  href: string;
  variant?: keyof typeof LINK_BUTTON;
  size?: "md" | "lg";
  icon?: ReactNode;
  block?: boolean;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className={cx(
        "ui-button inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-ctl text-[14px]",
        "transition-colors duration-[var(--dur-fast)]",
        size === "lg" ? "h-11 px-5" : "h-10 px-4",
        LINK_BUTTON[variant],
        block && "w-full"
      )}
    >
      {icon}
      {children}
    </Link>
  );
}

/* ---------------------------------- pills --------------------------------- */

/** The environment the draft is compared against, toned by class. */
export function EnvPill({ env }: { env: Pick<Environment, "name" | "class"> }) {
  return (
    <Chip tone={envTone(env.class)} icon={<EnvDot klass={env.class} />} title={`Compared with what ${env.name} runs`}>
      <span className="capitalize">{env.name}</span>
    </Chip>
  );
}

/* ------------------------------ pending rows ------------------------------ */

const KIND_ICON = { connection: Link2, domain: Globe, shared: Network } as const;

function RowLeading({ row }: { row: DraftRow }) {
  const tile = "inline-flex h-10 w-10 items-center justify-center rounded-card border border-line bg-bg2";
  if (row.mark) {
    return (
      <span className={tile}>
        <ServiceMark kind={row.mark} size={22} />
      </span>
    );
  }
  const Icon = KIND_ICON[row.kind as keyof typeof KIND_ICON] ?? Link2;
  return (
    <span className={cx(tile, "text-ink-mute")}>
      <Icon aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={1.75} />
    </span>
  );
}

/**
 * One pending change: mark, name, op word, real subtitle, mono est. $/mo and
 * — for services and resources — a chevron to Edit service.
 */
export function PendingRow({ row, href }: { row: DraftRow; href?: string }) {
  const price = rowMoney(row);
  const body = (
    <>
      <RowLeading row={row} />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 truncate text-[15px] font-medium leading-5 text-ink">{row.title}</span>
          <span
            className={cx(
              "shrink-0 text-[12.5px] font-medium",
              row.op === "delete" ? "text-err" : row.op === "create" ? "text-signal-text" : "text-ink-mute"
            )}
          >
            {row.opLabel}
          </span>
        </span>
        <span className="mt-0.5 block truncate text-[13.5px] leading-5 text-ink-mute" title={row.subtitle}>
          {row.subtitle}
        </span>
      </span>
      {price && <span className="shrink-0 font-mono text-[13px] text-ink">{price}</span>}
      {href ? (
        <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-ink-mute" />
      ) : (
        <span aria-hidden="true" className="w-4 shrink-0" />
      )}
    </>
  );
  const cls = "-mx-2 flex min-h-[76px] min-w-0 items-center gap-3.5 rounded-ctl px-2 py-3.5 text-left";
  return (
    <li className="list-none border-b border-line">
      {href ? (
        <Link
          href={href}
          className={cx(cls, "transition-colors duration-[var(--dur-fast)] hover:bg-inset")}
          aria-label={`Edit ${row.title} — ${row.opLabel.toLowerCase()} in this draft${price ? `, ${price}` : ""}`}
        >
          {body}
        </Link>
      ) : (
        <div className={cls}>{body}</div>
      )}
    </li>
  );
}

/* ------------------------------- connections ------------------------------ */

function End({ end }: { end: DraftConnection["from"] }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <ServiceMark kind={end.mark} size={18} />
      <span className="min-w-0 truncate text-[14px] text-ink">{end.name}</span>
    </span>
  );
}

export function ConnectionRow({ connection, href }: { connection: DraftConnection; href: string }) {
  const connected = connection.status === "connected";
  return (
    <li className="list-none border-b border-line">
      <Link
        href={href}
        className="-mx-2 flex min-h-[56px] min-w-0 items-center gap-3 rounded-ctl px-2 py-3 transition-colors duration-[var(--dur-fast)] hover:bg-inset"
        aria-label={`${connection.from.name} to ${connection.to.name}: ${CONNECTION_STATUS_LABEL[connection.status]}`}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          <End end={connection.from} />
          <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-ink-mute" />
          <End end={connection.to} />
        </span>
        <StatusBadge tone={connected ? "ok" : "idle"} toneWord={connected}>
          {CONNECTION_STATUS_LABEL[connection.status]}
        </StatusBadge>
      </Link>
    </li>
  );
}
