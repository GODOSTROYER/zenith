"use client";
/**
 * How a page puts controls into the chrome without rendering chrome (PLAN §4.3).
 *
 *   <TopBarActions>  right side of the top bar — Connect services, Find
 *                    service, Simulate changes, Exit simulation…
 *   <ToolbarRight>   right side of the project toolbar; while one is mounted it
 *                    replaces the default "Est. $/mo · Add service" — e.g.
 *                    "Est. $24/mo · Compare · Preview" on non-production.
 *
 * Both portal into a DOM node owned by the chrome, so the children keep their
 * React ancestry (project data, panel route, toasts). Outside a chrome that has
 * the slot (a focused flow has no toolbar) they render nothing.
 */
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useChromeSlots } from "./chrome-slot";

export function TopBarActions({ children }: { children: ReactNode }) {
  const { actions } = useChromeSlots();
  return actions ? createPortal(children, actions) : null;
}

export function ToolbarRight({ children }: { children: ReactNode }) {
  const { toolbarRight, claimToolbarRight } = useChromeSlots();
  useEffect(() => claimToolbarRight(), [claimToolbarRight]);
  return toolbarRight ? createPortal(children, toolbarRight) : null;
}
