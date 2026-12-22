"use client";
import {
  useId, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent, type MouseEvent,
} from "react";

type Panel = "rename" | "clone" | "move";
/** Each card owns its disclosure IDs and exact invoker. A permission/context
 * transition invalidates the draft; changing back cannot reopen it. */
export function useEnvironmentEditor(key: string, permitted: Record<Panel, boolean>) {
  const id = useId();
  const scope = useMemo(() => Symbol(key), [key]);
  const [form, setForm] = useState<{ scope: symbol; panel: Panel } | null>(null);
  const active = form?.scope === scope && permitted[form.panel] ? form.panel : null;
  const slots = useRef<Partial<Record<Panel, HTMLElement | null>>>({});
  const origin = useRef<HTMLButtonElement | null>(null);
  const focusedPanel = useRef<Panel | null>(null);

  useLayoutEffect(() => {
    if (!active) { focusedPanel.current = null; return; }
    if (focusedPanel.current === active) return;
    focusedPanel.current = active;
    const slot = slots.current[active];
    const first = slot?.querySelector<HTMLElement>(
      'input:not(:disabled):not([type=hidden]), ' +
      '[role="combobox"]:not(:disabled):not([tabindex="-1"]):not([aria-hidden="true"]), ' +
      'select:not(:disabled):not([tabindex="-1"]):not([aria-hidden="true"])',
    );
    (first ?? slot)?.focus();
  }, [active]);

  function close() {
    // The following plan dialog must return to a persistent trigger, not a
    // preview button that will unmount when this form closes.
    if (origin.current?.isConnected && !origin.current.disabled) {
      origin.current.focus({ preventScroll: true });
    }
    origin.current = null;
    setForm(null);
  }

  function trigger(panel: Panel) {
    return {
      "aria-expanded": active === panel,
      "aria-controls": id + "-" + panel,
      onClick(event: MouseEvent<HTMLButtonElement>) {
        if (!permitted[panel]) return;
        if (active === panel) { close(); return; }
        origin.current = event.currentTarget;
        setForm({ scope, panel });
      },
    };
  }

  function area(panel: Panel, label: string) {
    return {
      id: id + "-" + panel, role: "region", "aria-label": label, hidden: active !== panel, tabIndex: -1,
      ref(element: HTMLDivElement | null) { slots.current[panel] = element; },
      onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        // Escape first closes an open select menu; the next Escape closes the form.
        if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || !active) return;
        event.preventDefault();
        event.stopPropagation();
        close();
      },
    };
  }

  return { active, trigger, area, close };
}
