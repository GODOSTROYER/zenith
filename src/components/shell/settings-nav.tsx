"use client";
/**
 * The Settings sub-navigation, from `SETTINGS_NAV`: a left column on desktop,
 * a horizontal scroller on phones. The product layout puts it around every
 * Settings sub-page that `settingsFrame()` marks "nav"; the drawn document
 * pages (30, 43, 44) stand alone with "← Settings".
 *
 * The page beside it keeps its own scroll region: the column is fixed height
 * and the content area is the one that scrolls when the page does not.
 */
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "@/lib/format";
import { activeEntry, SETTINGS_NAV, SETTINGS_PAGES } from "./destinations";

const ITEM =
  "flex min-h-9 items-center gap-2.5 rounded-ctl px-2.5 text-[14px] outline-none " +
  "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)] " +
  "focus-visible:ring-2 focus-visible:ring-focus [@media(pointer:coarse)]:min-h-11";

export function SettingsNav({ className }: { className?: string }) {
  const pathname = usePathname();
  const current = activeEntry(pathname, SETTINGS_PAGES);

  return (
    <nav aria-label="Settings" className={className}>
      {/* Desktop: grouped column. */}
      <div className="hidden lg:block">
        <Link
          href="/workspace"
          className={cx(ITEM, "mb-3 font-semibold", pathname === "/workspace" ? "text-ink" : "text-ink-mute hover:text-ink")}
        >
          Settings
        </Link>
        {SETTINGS_NAV.map((group) => (
          <div key={group.id} className="mb-4">
            <p className="px-2.5 pb-1 text-[12px] font-medium text-ink-faint">{group.label}</p>
            <ul>
              {group.items.map((item) => {
                const active = item === current;
                return (
                  <li key={item.id}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={cx(ITEM, active ? "bg-signal-dim font-medium text-signal-text" : "text-ink-mute hover:bg-inset hover:text-ink")}
                    >
                      <item.icon className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>

      {/* Phones: one horizontal scroller. */}
      <ul className="flex gap-1 overflow-x-auto px-3 py-2 [scrollbar-width:none] lg:hidden">
        {SETTINGS_PAGES.map((item) => {
          const active = item === current;
          return (
            <li key={item.id} className="shrink-0">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cx(ITEM, "whitespace-nowrap", active ? "bg-signal-dim font-medium text-signal-text" : "text-ink-mute hover:bg-inset hover:text-ink")}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Settings sub-navigation beside (desktop) or above (phone) a Settings sub-page. */
export function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row">
      <SettingsNav className="shrink-0 border-b border-line lg:w-[248px] lg:overflow-y-auto lg:border-r lg:border-b-0 lg:px-4 lg:py-6" />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">{children}</div>
    </div>
  );
}
