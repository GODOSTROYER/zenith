"use client";
/**
 * The floating "∞ Gimbal  /" pill, bottom-centre of the canvas (05), and the
 * `/` shortcut that opens the Gimbal panel from anywhere on the canvas (D14).
 * The pill does not position itself; the canvas page places it.
 */
import { useEffect } from "react";
import Link from "next/link";
import { GimbalMark } from "@/components/marks";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { cx } from "@/lib/format";

/** The parts of a KeyboardEvent the shortcut reads — a plain object in tests. */
export interface ShortcutKeyEvent {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
  target: EventTarget | null;
}

/** True when focus is somewhere a "/" is text, not a command. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: string; isContentEditable?: boolean; type?: string; closest?: (s: string) => unknown };
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const nonText = ["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image"];
    return !nonText.includes((el.type ?? "text").toLowerCase());
  }
  // Inside a widget that owns its keys (a combobox listbox, a contenteditable ancestor).
  return Boolean(el.closest?.('[contenteditable=""], [contenteditable="true"], [role="combobox"], [role="textbox"]'));
}

/** Whether a keydown is the bare "/" that opens Gimbal. */
export function isGimbalShortcut(e: ShortcutKeyEvent): boolean {
  if (e.key !== "/" || e.defaultPrevented || e.isComposing) return false;
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  return !isTypingTarget(e.target);
}

/**
 * `/` opens the Gimbal panel while this is mounted (the canvas only). Already
 * open → no-op, so a held key does not stack history entries.
 */
export function useGimbalShortcut(enabled = true): void {
  const { panel, open } = usePanelRoute();
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isGimbalShortcut(e)) return;
      e.preventDefault();
      if (panel !== "gimbal") open("gimbal");
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [enabled, panel, open]);
}

export interface GimbalPillProps {
  /** register the `/` shortcut too (default true); pass false if the page calls `useGimbalShortcut` itself */
  shortcut?: boolean;
  className?: string;
}

export function GimbalPill({ shortcut = true, className }: GimbalPillProps) {
  const { panel, hrefFor } = usePanelRoute();
  useGimbalShortcut(shortcut);
  const active = panel === "gimbal";
  return (
    <Link
      href={hrefFor("gimbal")}
      scroll={false}
      data-tour="gimbal-pill"
      aria-current={active ? "true" : undefined}
      aria-keyshortcuts="/"
      title="Open Gimbal (/)"
      className={cx(
        "inline-flex h-11 items-center gap-2 rounded-full border border-coach-line bg-coach px-4 lg:gap-2.5 lg:pr-2 text-[14px] font-medium text-on-coach shadow-overlay outline-none",
        "transition-[filter] duration-[var(--dur-fast)] hover:brightness-110 focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
        className
      )}
    >
      <GimbalMark size={22} />
      <span>Gimbal</span>
      <kbd
        aria-hidden="true"
        className="hidden h-6 min-w-6 lg:inline-flex items-center justify-center rounded-[5px] border border-coach-line px-1.5 font-mono text-[12px] leading-none text-coach-mute"
      >
        /
      </kbd>
    </Link>
  );
}
