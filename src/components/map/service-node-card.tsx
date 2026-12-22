"use client";
/**
 * The service / resource card from the component sheet
 * (`reference/sheets/dashboard-components.webp`, screens 05, 24, 37, 61).
 *
 * Purely presentational: it knows nothing of React Flow, so panels (S9/S10)
 * render it as is. The map's node wrapper (`nodes.tsx`) passes its focus,
 * keyboard and accessibility props straight through to the root element.
 *
 *   full     mark · name · ⋯ / mono address / hairline / status · meta
 *   compact  mark · name · status · ⋯ / mono address (or role) · meta
 */
import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { Cloud, Link2, MoreHorizontal } from "lucide-react";
import { addressStateLabel, type AddressState } from "@/lib/view/serving-address";
import { ServiceMark } from "@/components/marks";
import { Chip } from "@/components/ui/chip";
import { StatusBadge, type StatusBadgeTone } from "@/components/ui/status-badge";
import { cx, fmtUsd } from "@/lib/format";
import type { ServiceMarkKind } from "@/lib/view/mark-kinds";
import type { ServiceStatusView } from "@/lib/view";

/** The right-hand meta of a card's footer (or second line, compact). */
export type NodeMeta =
  | { kind: "replicas"; count: number }
  /** externally hosted: the provider's display name ("AWS") with a cloud icon */
  | { kind: "provider"; label: string }
  /** linked (referenced / external): "Direct" with a link icon */
  | { kind: "direct" }
  /** estimated monthly cost — always carries `est.` (PLAN D2) */
  | { kind: "cost"; usd: number }
  | { kind: "version"; version: string }
  | { kind: "text"; text: string };

export type ServiceNodeCardVariant = "full" | "compact";
export type ServiceNodeCardDiff = "create" | "update" | "delete";

export interface ServiceNodeCardProps extends Omit<HTMLAttributes<HTMLDivElement>, "children" | "title"> {
  name: string;
  /** from `serviceKind(node).mark` */
  mark: ServiceMarkKind;
  /** mono sub-line: primary host, connection address or source path (`nodeAddress`) */
  address?: string | null;
  /** the address was invented by the sandbox provider (`Output.simulated`) */
  addressSimulated?: boolean;
  addressState?: AddressState;
  /** role line ("Website", "Database") — shown when there is no address, or instead of it with `showRole` */
  roleLabel?: string;
  /** environment screens (24–26) show the role line instead of the address */
  showRole?: boolean;
  /** `serviceStatus()` view; omitted → no status word */
  status?: Pick<ServiceStatusView, "label" | "tone" | "simulated" | "reason" | "replicas"> | null;
  meta?: NodeMeta | null;
  variant?: ServiceNodeCardVariant;
  /** selected: orange outline */
  selected?: boolean;
  /** a proposed / simulated change to this node: orange border + this line in accent text */
  changed?: string;
  /** with `changed`: the status word to show instead ("Scaling") */
  changedStatus?: string;
  /** staged diff against what the environment runs: create = dashed, delete = ghost */
  diff?: ServiceNodeCardDiff;
  /** provider drift on this node */
  drift?: { severity: "low" | "medium" | "high"; detail: string };
  /** a deployment is touching this node right now (pulsing ring) */
  live?: boolean;
  /** ⋯ button; hidden when absent. Receives viewport coordinates to anchor a menu. */
  onMenu?: (x: number, y: number) => void;
  /** replaces the ⋯ button (e.g. `v2.1 ›` in environment compare) */
  headerAction?: ReactNode;
  /** `data-tour` hook for the product tour */
  tour?: string;
  /** tooltip on the whole card */
  cardTitle?: string;
  /** fade the card (a filter is running and it does not match) */
  dimmed?: boolean;
}

const plural = (n: number) => `${n} ${n === 1 ? "replica" : "replicas"}`;

function Meta({ meta, className }: { meta: NodeMeta; className?: string }) {
  const cls = cx("inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[12px] leading-none text-ink-mute", className);
  switch (meta.kind) {
    case "replicas":
      return <span className={cx(cls, "tnum")}>{plural(meta.count)}</span>;
    case "provider":
      return (
        <span className={cls} title={`Hosted on ${meta.label}`}>
          <Cloud aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.75} />
          {meta.label}
        </span>
      );
    case "direct":
      return (
        <span className={cls} title="Linked directly — Zenith reads it, never changes it">
          <Link2 aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.75} />
          Direct
        </span>
      );
    case "cost":
      return (
        <span className={cx(cls, "tnum font-mono")} title="Estimated monthly cost at list prices">
          {fmtUsd(meta.usd)}
          <span className="opacity-75">/mo est.</span>
        </span>
      );
    case "version":
      return <span className={cx(cls, "font-mono text-signal-text")}>{meta.version}</span>;
    case "text":
      return <span className={cls}>{meta.text}</span>;
  }
}

/** Plain-text form of the meta, for accessible names. */
export function metaText(meta: NodeMeta | null | undefined): string | undefined {
  if (!meta) return undefined;
  switch (meta.kind) {
    case "replicas":
      return plural(meta.count);
    case "provider":
      return `hosted on ${meta.label}`;
    case "direct":
      return "linked directly";
    case "cost":
      return `${fmtUsd(meta.usd)} a month, estimated`;
    case "version":
      return meta.version;
    case "text":
      return meta.text;
  }
}

function Status({
  status,
  changedStatus,
  compact,
}: {
  status: ServiceNodeCardProps["status"];
  changedStatus?: string;
  compact: boolean;
}) {
  if (changedStatus) {
    return (
      <StatusBadge tone="running" toneWord className="text-[12.5px]">
        {changedStatus}
      </StatusBadge>
    );
  }
  if (!status) return null;
  const tone: StatusBadgeTone = status.tone;
  const detail = [status.replicas, status.reason].filter(Boolean).join(" — ");
  const title = `${status.simulated ? "Simulated health: " : ""}${status.label}${detail ? ` (${detail})` : ""}`;
  return (
    <span title={title} className="inline-flex min-w-0 items-center">
      <StatusBadge
        tone={tone}
        toneWord={tone !== "idle"}
        // Honesty label (PLAN D2): sandbox health says so, visibly where there is room.
        secondary={status.simulated && !compact ? "Simulated" : undefined}
        secondaryTone="idle"
        className="text-[12.5px]"
      >
        {status.label}
        {status.simulated && compact && <span className="sr-only"> (simulated)</span>}
      </StatusBadge>
    </span>
  );
}

function MenuButton({ name, onMenu }: { name: string; onMenu: (x: number, y: number) => void }) {
  return (
    <button
      type="button"
      // The card itself is the tab stop; the context-menu key opens the same menu.
      tabIndex={-1}
      aria-label={`Actions for ${name}`}
      title="Actions"
      onClick={(e) => {
        e.stopPropagation();
        const box = e.currentTarget.getBoundingClientRect();
        onMenu(box.left, box.bottom + 4);
      }}
      onKeyDown={(e) => e.stopPropagation()}
      className="-mr-1.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-ctl text-ink-mute hover:bg-inset hover:text-ink"
    >
      <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
    </button>
  );
}

function Chips({ diff, drift, changed }: Pick<ServiceNodeCardProps, "diff" | "drift" | "changed">) {
  return (
    <>
      {diff === "create" && <Chip tone="signal">new</Chip>}
      {diff === "delete" && <Chip tone="err">removing</Chip>}
      {diff === "update" && !changed && <Chip tone="signal">changed</Chip>}
      {drift && (
        // Same grammar as the diff chip: "is this node not what I think?"
        <Chip tone={drift.severity === "high" ? "err" : "warn"} title={drift.detail}>
          drift
        </Chip>
      )}
    </>
  );
}

export const ServiceNodeCard = forwardRef<HTMLDivElement, ServiceNodeCardProps>(function ServiceNodeCard(
  {
    name,
    mark,
    address,
    addressSimulated,
    addressState,
    roleLabel,
    showRole,
    status,
    meta,
    variant = "full",
    selected,
    changed,
    changedStatus,
    diff,
    drift,
    live,
    onMenu,
    headerAction,
    tour,
    cardTitle,
    dimmed,
    className,
    style,
    ...rest
  },
  ref
) {
  const compact = variant === "compact";
  const ghost = diff === "delete";
  const line = showRole ? roleLabel : (address ?? roleLabel);
  const lineIsAddress = !showRole && Boolean(address);
  const subLine = ghost ? "Removed on next deploy" : line;
  const right = changed ? (
    <span className="min-w-0 truncate text-[12px] font-medium leading-none text-signal-text" title={changed}>
      {changed}
    </span>
  ) : meta ? (
    <Meta meta={meta} />
  ) : null;
  const action = headerAction ?? (onMenu ? <MenuButton name={name} onMenu={onMenu} /> : null);

  return (
    <div
      ref={ref}
      data-tour={tour}
      data-variant={variant}
      title={cardTitle}
      className={cx(
        "group/card relative flex h-full w-full flex-col overflow-visible rounded-card border bg-bg2 text-left",
        "transition-[border-color,box-shadow,opacity] duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]",
        compact ? "justify-center gap-2.5 px-3.5 py-3" : "px-4 pt-3.5 pb-3",
        ghost
          ? "border-dashed border-err/70 opacity-60"
          : changed
            ? "border-signal border-[1.5px]"
            : diff === "create"
              ? "border-dashed border-signal"
              : "border-line",
        selected && "border-signal ring-[3px] ring-signal-dim",
        dimmed && "opacity-30",
        className
      )}
      style={style}
      {...rest}
    >
      {live && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-1 rounded-card ring-2 ring-signal/55 motion-safe:animate-pulse"
        />
      )}

      {/* header */}
      <div className="flex min-w-0 items-center gap-2.5">
        <ServiceMark kind={mark} size={compact ? 20 : 24} />
        <span
          className={cx(
            "min-w-0 flex-1 truncate font-semibold leading-tight text-ink",
            compact ? "text-[15px]" : "text-[16px]",
            ghost && "line-through decoration-err/70"
          )}
          title={name}
        >
          {name}
        </span>
        <Chips diff={diff} drift={drift} changed={changed} />
        {compact && <Status status={status} changedStatus={changedStatus} compact />}
        {action}
      </div>

      {/* sub-line */}
      <div className={cx("flex min-w-0 items-center gap-2", compact ? "" : "mt-2.5")}>
        <span
          className={cx(
            "min-w-0 flex-1 truncate text-[12.5px] leading-tight",
            lineIsAddress || showRole ? "font-mono text-ink-mute" : "text-ink-mute",
            ghost && "text-err"
          )}
          title={
            subLine
              ? `${subLine}${lineIsAddress && addressState ? ` · ${addressStateLabel[addressState]}` : lineIsAddress && addressSimulated ? " · simulated address" : ""}`
              : undefined
          }
        >
          {subLine ?? " "}
          {lineIsAddress && addressSimulated && <span className="sr-only"> (simulated)</span>}
        </span>
        {compact && right}
      </div>

      {/* footer */}
      {!compact && (
        <div className="mt-auto flex min-w-0 items-center justify-between gap-3 border-t border-line pt-3">
          <Status status={status} changedStatus={changedStatus} compact={false} />
          {right}
        </div>
      )}
    </div>
  );
});
