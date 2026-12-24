"use client";
/**
 * Canvas / Overview / Deploys / Logs / Metrics (05, 07–10), from
 * `PROJECT_VIEWS`, plus a trailing ⋯ More menu from `PROJECT_MORE` (D11).
 * Links keep the selected environment (except Activity, which opens the
 * workspace audit log filtered to the project). The selected tab is tinted; on a More
 * destination no tab is selected and the More button shows as active.
 */
import { useCallback, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import { MenuItem, Popover } from "@/components/ui/popover";
import { cx } from "@/lib/format";
import { activeEntry, PROJECT_MORE, PROJECT_VIEWS, projectSlugOf } from "./destinations";
import { useProjectDataOptional } from "./project-context";
import { useProjectHref } from "./use-project-href";
import { TOOLBAR_GROUP } from "./chrome-styles";

const TAB =
  "relative inline-flex h-[34px] shrink-0 items-center justify-center rounded-[5px] text-[14px] font-medium outline-none " +
  "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)] " +
  "focus-visible:ring-2 focus-visible:ring-focus [@media(pointer:coarse)]:h-10";

export function ViewTabs({ className }: { className?: string }) {
  const pathname = usePathname();
  const href = useProjectHref();
  const slug = useProjectDataOptional()?.project.slug ?? projectSlugOf(pathname) ?? "";
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const current = activeEntry(pathname, PROJECT_VIEWS);
  const more = activeEntry(pathname, PROJECT_MORE);

  return (
    <nav
      aria-label="Project views"
      data-tour="view-tabs"
      className={cx(TOOLBAR_GROUP, "min-w-0 gap-0.5 p-1 [@media(pointer:coarse)]:h-12", className)}
    >
      <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
        {PROJECT_VIEWS.map((tab) => {
          const active = tab === current;
          return (
            <Link
              key={tab.id}
              href={href(tab.seg)}
              aria-current={active ? "page" : undefined}
              className={cx(
                TAB,
                "flex-1 px-1.5 lg:min-w-[86px] lg:flex-none lg:px-4",
                active ? "bg-signal-dim text-signal-text" : "text-ink-mute hover:bg-inset hover:text-ink"
              )}
            >
              {tab.label}
            </Link>
          );
        })}
      </div>
      <Popover
        open={open}
        onClose={close}
        label="More project pages"
        width={260}
        trigger={
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={more ? `More project pages, current: ${more.label}` : "More project pages"}
            title="More"
            onClick={() => setOpen((o) => !o)}
            className={cx(
              TAB,
              "w-9 [@media(pointer:coarse)]:w-10",
              more ? "bg-signal-dim text-signal-text" : "text-ink-mute hover:bg-inset hover:text-ink"
            )}
          >
            <MoreHorizontal className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
          </button>
        }
      >
        {PROJECT_MORE.map((entry) => (
          <MenuItem
            key={entry.id}
            href={entry.outside ? entry.outside(slug) : href(entry.seg)}
            onClick={close}
            hint={entry === more ? "Current" : undefined}
            className={entry === more ? "bg-signal-dim" : undefined}
            icon={<entry.icon className="h-4 w-4" aria-hidden="true" />}
            description={entry.description}
          >
            {entry.label}
          </MenuItem>
        ))}
      </Popover>
    </nav>
  );
}
