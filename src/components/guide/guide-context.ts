"use client";
/**
 * The guide layer's public controls. `GuideProvider` (guide-provider.tsx)
 * supplies them; anything else — the Gimbal panel's "Explain this screen", an
 * avatar-menu "Take the tour", the command palette — calls `useGuide()`.
 * Outside the provider it returns null, so callers render no entry point
 * rather than a dead control.
 */
import { createContext, useContext } from "react";
import type { TourId } from "./types";

export interface GuideControls {
  /** start (or restart) a tour from its first step, if its anchors are on this screen */
  startTour(id: TourId | "access", opener?: HTMLElement | null): void;
  /** Only when this signed workspace has an actual, eligible first target. */
  canStartWorkspaceTour?: boolean;
  /** the tour currently showing, if any */
  activeTour: TourId | "access" | null;
  /** enter 56 Explain this screen — clicks are intercepted, nothing in the project changes */
  startExplain(): void;
  exitExplain(): void;
  explaining: boolean;
}

export const GuideContext = createContext<GuideControls | null>(null);

export function useGuide(): GuideControls | null {
  return useContext(GuideContext);
}
