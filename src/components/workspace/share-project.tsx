"use client";
/**
 * "Share" in the project bar (05, 07, sheet "project sharing header"). A
 * minimal working version: the project's link to copy, who can open it today
 * (everyone in the workspace — per-project membership does not exist, D5) and
 * the way to manage access. Slice S2 takes this file over and builds the
 * drawn sharing sheet.
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, Copy, UserPlus } from "lucide-react";
import { Popover } from "@/components/ui/popover";
import { useShell } from "@/components/shell/shell-context";
import { cx } from "@/lib/format";

export interface ShareProjectProps {
  slug: string;
  /** the project's display name, when known */
  name?: string;
  /** the word only, no icon at any width (phones always drop the icon, 05) */
  compact?: boolean;
  className?: string;
}

export function ShareProject({ slug, name, compact = false, className }: ShareProjectProps) {
  const { boot } = useShell();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState("");
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => setOrigin(window.location.origin), []);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const path = `/p/${encodeURIComponent(slug)}`;
  const link = `${origin}${path}`;
  const members = boot?.members.length;
  const label = name ? `Share ${name}` : "Share project";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      /* the field stays selectable for a manual copy */
    }
  };

  return (
    <Popover
      open={open}
      onClose={close}
      label={label}
      role="dialog"
      width={340}
      trigger={
        <button
          type="button"
          data-tour="share"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={compact ? label : undefined}
          onClick={() => setOpen((o) => !o)}
          className={cx(
            "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-ctl border border-control-line bg-bg2 text-[14px] font-medium text-ink outline-none",
            "transition-colors duration-[var(--dur-fast)] hover:border-line-strong hover:bg-inset focus-visible:ring-2 focus-visible:ring-focus [@media(pointer:coarse)]:h-11",
            compact ? "px-3" : "px-3 lg:px-4",
            className
          )}
        >
          {!compact && <UserPlus className="hidden h-4 w-4 lg:block" strokeWidth={1.75} aria-hidden="true" />}
          Share
        </button>
      }
    >
      <div className="px-4 pt-3.5 pb-3">
        <h2 className="text-[15px] font-semibold text-ink">{label}</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-mute">
          Everyone in {boot?.workspace?.name ?? "this workspace"}
          {members ? ` (${members} ${members === 1 ? "member" : "members"})` : ""} can open this project. Their role
          decides what they can change.
        </p>
        <div className="mt-3 flex items-center gap-2">
          <input
            readOnly
            aria-label="Project link"
            value={link || path}
            onFocus={(e) => e.currentTarget.select()}
            className="h-9 min-w-0 flex-1 rounded-ctl border border-control-line bg-inset px-2.5 font-mono text-[12.5px] text-ink outline-none focus-visible:border-focus"
          />
          <button
            type="button"
            onClick={() => void copy()}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-ctl border border-control-line bg-bg2 px-3 text-[13px] font-medium text-ink outline-none hover:bg-inset focus-visible:ring-2 focus-visible:ring-focus"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-ok" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
            {copied ? "Copied" : "Copy link"}
          </button>
        </div>
        <span role="status" className="sr-only">
          {copied ? "Link copied" : ""}
        </span>
      </div>
      <div className="border-t border-line px-2 py-2">
        <Link
          href="/workspace/team"
          onClick={close}
          className="flex min-h-10 items-center justify-between gap-2 rounded-ctl px-2.5 text-[14px] font-semibold text-signal-text outline-none hover:bg-inset focus-visible:ring-2 focus-visible:ring-focus"
        >
          Manage access
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </Popover>
  );
}
