"use client";
import { createContext, useContext } from "react";

/**
 * The chrome's DOM destinations. Pages portal controls into them (see
 * `slots.tsx`) and keep their real provider ancestry — a control rendered into
 * the top bar still reads the project it was rendered under.
 */
export interface HeaderProjectEnvironment { slug: string; envId: string }

export interface ChromeSlots {
  /** Publish the mounted project’s actual selection to links outside ProjectProvider. */
  registerHeaderEnvironment: (scope: HeaderProjectEnvironment) => () => void;
  /** right side of the top bar, before Share / theme / avatar: `<TopBarActions>` */
  actions: HTMLElement | null;
  /** right side of the project toolbar: `<ToolbarRight>` */
  toolbarRight: HTMLElement | null;
  /** the project bar's environment pill position (filled by the project layout) */
  environment: HTMLElement | null;
  /** how many `<ToolbarRight>` are mounted; the default cost + Add service hide while > 0 */
  toolbarRightClaims: number;
  claimToolbarRight: () => () => void;
}

const NO_SLOTS: ChromeSlots = {
  registerHeaderEnvironment: () => () => {},
  actions: null,
  toolbarRight: null,
  environment: null,
  toolbarRightClaims: 0,
  claimToolbarRight: () => () => {},
};

export const ChromeSlotsContext = createContext<ChromeSlots>(NO_SLOTS);

export function useChromeSlots(): ChromeSlots {
  return useContext(ChromeSlotsContext);
}

/**
 * The top bar's page-actions destination, for callers of the original
 * single-slot API. New code uses `<TopBarActions>`.
 */
export function useChromeSlot(): HTMLElement | null {
  return useContext(ChromeSlotsContext).actions;
}
