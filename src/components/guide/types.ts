/**
 * The guide layer's shared shapes (54 Workspace tour, 55 Project walkthrough,
 * 56 Explain this screen). Content (tours, tips, explanations) lives in
 * `content/`; the engine (provider, storage, explain mode) reads only these
 * types, so copy and engine can change independently.
 *
 * Anchors are `data-tour` hooks placed by the screen owners (see README.md for
 * the list). A step whose anchor is not on the page is dormant: it is never
 * shown and never blocks the tour — the engine skips to the next step that has
 * an anchor, or waits silently for a one-shot tip's anchor to appear.
 */
import type { TourId, TourProgress, TourState } from "@/lib/stubs/tour";

export type { TourId, TourProgress, TourState };

/** A `data-tour` hook value, e.g. "new-project". The engine resolves `[data-tour="<id>"]`. */
export type TourAnchor = string;

export interface TourStep {
  /** stable id, unique within its tour */
  id: string;
  anchor: TourAnchor;
  /** coach-mark overline: "Workspace", "Projects", "Canvas" */
  context: string;
  /** "Start your first project" */
  title: string;
  /** one or two sentences, in the product's voice */
  body: string;
  /** preferred side of the anchor; the CoachMark flips when it does not fit */
  placement?: "right" | "left" | "bottom" | "top";
  /** primary label for this step; defaults to "Next" ("Done" on the last step) */
  primary?: string;
  /** true when the copy is drawn in the design; false = written by S10 for owner review */
  drawn: boolean;
}

/** Which audience a tour is offered to on its screen. */
export type TourAudience = "empty-workspace" | "populated-workspace" | "viewer-without-projects" | "project";

export interface TourDefinition {
  id: TourId | "access";
  /** where it is offered: a pathname matcher (e.g. /^\/overview$/) */
  route: RegExp;
  audience: TourAudience;
  /** step 1's primary on the empty workspace is "Show me around" */
  firstPrimary?: string;
  /** secondary label on every step: "Skip tour" (multi-step) — single-step tours have none */
  skipLabel?: string;
  steps: TourStep[];
}

/** One-shot tip (55 s1–s3): "Skip tips" ends all tips, "Got it" ends this one. */
export interface TipDefinition {
  id: string;
  route: RegExp;
  anchor: TourAnchor;
  context: string;
  title: string;
  body: string;
  placement?: "right" | "left" | "bottom" | "top";
  drawn: boolean;
}

/** What explain mode (56) shows for a picked control, keyed by its `data-explain` or `data-tour` id. */
export interface ExplainEntry {
  title: string;
  body: string;
}

/** The screen explain mode names in its overline: "Explain · Canvas". */
export interface ExplainScreen {
  id: string;
  label: string;
}
