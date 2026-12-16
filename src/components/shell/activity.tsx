"use client";
/**
 * Recent activity: every toast also lands here, so a notification that
 * auto-dismissed is never simply gone — including across a refresh, which is
 * exactly when someone looks for the one they missed. The durable record lives
 * on a project's Activity page, and every row leads there; this is the last few
 * minutes, in reach from the avatar menu anywhere.
 *
 * `ActivityProvider` (in the product frame) owns the buffer and the
 * `window.__zenithActivity` hook the toast queue calls; `useActivity()` reads
 * it; `ActivityDrawer` shows it.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Drawer } from "@/components/ui/drawer";
import { StatusDot, type DotStatus } from "@/components/ui/status-dot";
import { TimeAgo } from "@/components/ui/time-ago";
import { type ToastRecord } from "@/components/ui/toast";
import { useShell } from "./shell-context";
import { activityTarget, normalizeActivity, UNAVAILABLE_NOTE } from "./activity-target";
import { projectSlugOf } from "./destinations";

export const ACTIVITY_KEEP = 20;

/** Per-tab, so a reload keeps the buffer and a new tab starts clean. */
const STORE_KEY = "zenith-activity";

const DOT: Record<string, DotStatus> = { ok: "ok", warn: "warn", err: "err", info: "info" };

function read(): ToastRecord[] {
  try {
    const raw = sessionStorage.getItem(STORE_KEY);
    return normalizeActivity(raw ? JSON.parse(raw) : [], ACTIVITY_KEEP);
  } catch {
    /* private mode or corrupt entry — an empty buffer is the honest fallback */
    return [];
  }
}

function write(items: ToastRecord[]): void {
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(items));
  } catch {
    /* the in-memory buffer still works for this page */
  }
}

export interface ActivityState {
  items: ToastRecord[];
  /** notifications since the list was last opened (capped at 99) */
  unseen: number;
  markSeen: () => void;
}

const ActivityContext = createContext<ActivityState>({ items: [], unseen: 0, markSeen: () => {} });

export function useActivity(): ActivityState {
  return useContext(ActivityContext);
}

export function ActivityProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastRecord[]>([]);
  const [unseen, setUnseen] = useState(0);

  useEffect(() => setItems(read()), []);

  useEffect(() => {
    window.__zenithActivity = (toast) => {
      setItems((list) => {
        const next = [toast, ...list].slice(0, ACTIVITY_KEEP);
        write(next);
        return next;
      });
      setUnseen((n) => Math.min(n + 1, 99));
    };
    return () => {
      delete window.__zenithActivity;
    };
  }, []);

  const markSeen = useCallback(() => setUnseen(0), []);
  const value = useMemo(() => ({ items, unseen, markSeen }), [items, unseen, markSeen]);
  return <ActivityContext.Provider value={value}>{children}</ActivityContext.Provider>;
}

/** The rows, each leading to the trail of the project it is about. */
export function ActivityList({ onNavigate }: { onNavigate?: () => void }) {
  const { items } = useActivity();
  const { boot } = useShell();
  const projects = boot?.projects;

  if (items.length === 0)
    return (
      <p className="px-1 py-8 text-center text-[13px] text-ink-faint">
        Nothing yet. Actions you take show up here as they happen.
      </p>
    );

  return (
    <ul className="-mx-1">
      {items.map((t) => {
        // Per row, from the identity the notification itself carries.
        const target = activityTarget(t, projects);
        const body = (
          <>
            <StatusDot status={DOT[t.kind] ?? "info"} className="mt-1.5" />
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] text-ink">{t.title}</span>
              {t.body && <span className="mt-0.5 block text-[12.5px] text-ink-mute">{t.body}</span>}
              {target.kind === "unavailable" && (
                <span className="mt-0.5 block text-[12px] text-ink-faint">
                  {UNAVAILABLE_NOTE} — that project was removed, or it is not one you can open.
                </span>
              )}
            </span>
            <TimeAgo iso={t.ts} className="shrink-0 text-[12px] text-ink-faint" />
          </>
        );
        return (
          <li key={t.id} className="border-b border-line last:border-b-0">
            {target.kind === "link" ? (
              <Link
                href={target.href}
                onClick={onNavigate}
                title={`Open the activity trail of ${target.projectName}`}
                className="flex items-start gap-2.5 rounded-ctl px-2 py-3 transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)] hover:bg-inset"
              >
                {body}
              </Link>
            ) : (
              <span
                className="flex items-start gap-2.5 px-2 py-3"
                title={
                  target.kind === "unavailable"
                    ? `${UNAVAILABLE_NOTE}: the project this notification came from is not in this workspace any more.`
                    : undefined
                }
              >
                {body}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The footer's "see all" — a place to go, not a claim about any one row: the
 * trail of the project you are looking at, or the first one, named so it is
 * never mistaken for the workspace's whole history.
 */
function ActivityFooter({ onNavigate }: { onNavigate?: () => void }) {
  const { boot } = useShell();
  const pathname = usePathname();
  const projects = boot?.projects;
  const routeSlug = projectSlugOf(pathname);
  const here = routeSlug ? projects?.find((p) => p.slug === routeSlug) : projects?.[0];
  if (here)
    return (
      <Link
        href={`/p/${encodeURIComponent(here.slug)}/activity`}
        onClick={onNavigate}
        className="text-[13px] font-medium text-signal-text hover:underline"
      >
        See all activity in {here.name} →
      </Link>
    );
  if (projects)
    return (
      <span
        className="text-[13px] text-ink-faint"
        title="The durable trail lives on a project's Activity page, and this workspace has no project yet."
      >
        No activity trail yet — create a project first.
      </span>
    );
  return <span className="text-[13px] text-ink-faint">Loading this workspace…</span>;
}

/** The recent list as a side sheet, opened from the avatar menu. */
export function ActivityDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Recent activity"
      description={`The last ${ACTIVITY_KEEP} notifications in this tab.`}
      width={420}
      footer={
        <footer className="flex w-full items-center">
          <ActivityFooter onNavigate={onClose} />
        </footer>
      }
    >
      <ActivityList onNavigate={onClose} />
    </Drawer>
  );
}
