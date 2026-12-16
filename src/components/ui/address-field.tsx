import type { ReactNode } from "react";
import { ExternalLink, Link2 } from "lucide-react";
import { cx } from "@/lib/format";
import { CopyButton } from "./copy-button";

export interface AddressFieldProps {
  /** the address, shown verbatim in mono: "atlas.zenith.app" */
  value: string;
  /** what it is, for the copy/open names and the group: "Public address" */
  label: string;
  /** adds an open-in-new-tab link; usually `https://${value}` */
  href?: string;
  /** leading icon; defaults to a link glyph on `inline`, none on `hero`; pass `null` for none */
  icon?: ReactNode | null;
  /** hide the copy button (rare: values that must not leave the page) */
  copyable?: boolean;
  /**
   * `inline` — one mono line in a bordered field (21, 22);
   * `hero` — the value large in the UI face with a `detail` line beneath (23 "app.example.com → atlas.zenith.app").
   */
  variant?: "inline" | "hero";
  /** hero: the line under the value */
  detail?: ReactNode;
  className?: string;
}

/** A read-only address with copy and optional open (21, 22, 23). */
export function AddressField({
  value,
  label,
  href,
  icon,
  copyable = true,
  variant = "inline",
  detail,
  className,
}: AddressFieldProps) {
  const hero = variant === "hero";
  const lead = icon === undefined ? (hero ? null : <Link2 className="h-4 w-4" />) : icon;
  const what = label.toLowerCase();
  return (
    <div
      role="group"
      aria-label={label}
      className={cx(
        "flex min-w-0 items-center gap-3 rounded-card border border-line bg-bg2",
        hero ? "min-h-24 px-4 py-4" : "min-h-[52px] py-2 pl-3.5 pr-2",
        className
      )}
    >
      {lead && (
        <span aria-hidden="true" className="inline-flex shrink-0 text-ink-mute">
          {lead}
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span
          className={cx(
            "min-w-0 select-all truncate text-ink",
            hero ? "text-[19px] font-medium leading-6" : "font-mono text-[13.5px]"
          )}
        >
          {value}
        </span>
        {hero && detail != null && (
          <span className="min-w-0 truncate font-mono text-[12.5px] text-ink-mute">{detail}</span>
        )}
      </div>
      <div className={cx("flex shrink-0 items-center gap-1", hero && "self-start")}>
        {copyable && <CopyButton value={value} what={what} />}
        {href && (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${what} in a new tab`}
            title={`Open ${what} in a new tab`}
            className="inline-flex h-8 w-8 items-center justify-center rounded-ctl text-ink-mute hover:bg-inset hover:text-ink [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          >
            <ExternalLink aria-hidden="true" className="h-4 w-4" />
          </a>
        )}
      </div>
    </div>
  );
}
