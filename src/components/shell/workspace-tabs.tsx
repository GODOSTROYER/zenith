"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "@/lib/format";
import { activeEntry, WORKSPACE_TABS } from "./destinations";

export type WorkspaceTabsVariant = "bar" | "row" | "icons";

/**
 * Projects / Usage / Settings (01, 02, 06).
 *
 * - `bar`   desktop: centred in the top bar, icon + label, orange underline.
 * - `row`   phone: a full-width second row under the bar (06).
 * - `icons` phone on Projects: the other tabs as icon buttons in the bar (01).
 */
export function WorkspaceTabs({ variant = "bar", className }: { variant?: WorkspaceTabsVariant; className?: string }) {
  const pathname = usePathname();
  const current = activeEntry(pathname, WORKSPACE_TABS);

  if (variant === "icons")
    return (
      <nav aria-label="Workspace" data-tour="workspace-tabs" className={cx("flex items-center", className)}>
        {WORKSPACE_TABS.filter((tab) => tab !== current).map((tab) => (
          <Link
            key={tab.id}
            href={tab.href}
            data-tour={tab.id === "usage" || tab.id === "settings" ? `workspace-${tab.id}` : undefined}
            aria-label={tab.label}
            title={tab.label}
            className="inline-flex h-9 w-9 items-center justify-center rounded-ctl text-ink-mute transition-colors hover:bg-inset hover:text-ink [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          >
            <tab.icon className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
          </Link>
        ))}
      </nav>
    );

  return (
    <nav
      aria-label="Workspace"
      data-tour="workspace-tabs"
      className={cx(
        "flex items-stretch",
        variant === "bar" ? "h-full gap-2" : "h-14 border-b border-line bg-bg1 px-2",
        className
      )}
    >
      {WORKSPACE_TABS.map((tab) => {
        const active = tab === current;
        return (
          <Link
            key={tab.id}
            href={tab.href}
            data-tour={tab.id === "usage" || tab.id === "settings" ? `workspace-${tab.id}` : undefined}
            aria-current={active ? "page" : undefined}
            className={cx(
              "relative inline-flex items-center justify-center gap-2 px-3 text-[14px] font-medium outline-none",
              "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]",
              "focus-visible:after:absolute focus-visible:after:inset-x-1 focus-visible:after:inset-y-3 focus-visible:after:rounded-ctl focus-visible:after:ring-2 focus-visible:after:ring-focus",
              variant === "row" && "flex-1",
              active ? "text-ink" : "text-ink-mute hover:text-ink"
            )}
          >
            <tab.icon className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{tab.label}</span>
            <span
              aria-hidden="true"
              className={cx(
                "absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-signal transition-opacity motion-reduce:transition-none",
                variant === "row" && "inset-x-4",
                active ? "opacity-100" : "opacity-0"
              )}
            />
          </Link>
        );
      })}
    </nav>
  );
}
