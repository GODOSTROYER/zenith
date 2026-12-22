/**
 * The guide's decisions, as pure functions: which tour to offer, which step
 * to show, which tip is due, and which single coach mark wins. The provider
 * (guide-provider.tsx) only feeds these the URL, the workspace facts, the
 * stored progress and "is this anchor on the page".
 *
 * BRANDING: a compulsory tour is not allowed. Nothing here starts a tour the
 * person has finished or skipped, unless they ask (`?tour=<id>`, startTour).
 */
import type { TipDefinition, TourDefinition, TourStep } from "./types";
import type { GuideState, GuideTourKey } from "./guide-storage";

export type HasAnchor = (anchor: string) => boolean;

export interface WorkspaceFacts {
  role: "admin" | "editor" | "viewer" | null;
  projectCount: number;
}

/** 54: which workspace tour fits this person — empty (s1), populated (s2), viewer with nothing shared (s3). */
export function workspaceTourFor(facts: WorkspaceFacts): "workspace" | "projects" | "access" {
  if (facts.projectCount > 0) return "projects";
  return facts.role === "viewer" ? "access" : "workspace";
}

/** `/p/<slug>` with no sub-view — the canvas. */
export function isCanvasRoute(pathname: string): boolean {
  return /^\/p\/[^/]+\/?$/.test(pathname);
}

export function isOverviewRoute(pathname: string): boolean {
  return /^\/overview\/?$/.test(pathname);
}

const RESUMABLE = new Set(["not_started", "in_progress"]);

/**
 * The tour to offer on this screen, if any. Never offers a tour that is
 * skipped or done. `in_progress` resumes where it stopped.
 */
export function tourToOffer(input: {
  pathname: string;
  facts: WorkspaceFacts;
  state: GuideState;
  tours: readonly TourDefinition[];
}): GuideTourKey | null {
  const { pathname, state, tours } = input;
  let id: GuideTourKey | null = null;
  // Entering (or returning to) a workspace is not consent to open a guide.
  if (isCanvasRoute(pathname)) id = "canvas";
  if (!id) return null;
  const def = tours.find((t) => t.id === id);
  if (!def || !def.route.test(pathname)) return null;
  return RESUMABLE.has(state[id].status) ? id : null;
}

/** `?tour=<id>` — an explicit request, honoured whatever the stored status. */
export function tourFromSearch(search: URLSearchParams, tours: readonly TourDefinition[]): GuideTourKey | null {
  const raw = search.get("tour");
  if (!raw) return null;
  return (tours.find((t) => t.id === raw)?.id as GuideTourKey | undefined) ?? null;
}

/** Explain mode is requested by `?explain=1` (or `true`). */
export function explainFromSearch(search: URLSearchParams): boolean {
  const v = search.get("explain");
  return v === "1" || v === "true";
}

/** The first step at or after `from` whose anchor is on the page; -1 when none is. Dormant steps are skipped. */
export function nextPresentStep(steps: readonly TourStep[], from: number, hasAnchor: HasAnchor): number {
  const seen = new Set<string>();
  for (let i = 0; i < steps.length; i++) {
    const anchor = steps[i].anchor;
    if (seen.has(anchor) || !hasAnchor(anchor)) continue;
    seen.add(anchor);
    if (i >= Math.max(0, from)) return i;
  }
  return -1;
}

export interface StepView {
  index: number;
  step: TourStep;
  /** position among the steps that are present ("2 of 3"), 1-based */
  current: number;
  total: number;
  last: boolean;
  primaryLabel: string;
  /** secondary label ("Skip tour"); undefined for single-step tours */
  skipLabel?: string;
}

/**
 * What to show for a tour that stands at `stored`: the step itself when its
 * anchor is present, otherwise the next present one. Null when nothing of the
 * tour is on this page — then nothing shows at all.
 */
export function stepView(def: TourDefinition, stored: number, hasAnchor: HasAnchor): StepView | null {
  const index = nextPresentStep(def.steps, stored, hasAnchor);
  if (index < 0) return null;
  const present: number[] = [];
  for (let at = nextPresentStep(def.steps, 0, hasAnchor); at >= 0; at = nextPresentStep(def.steps, at + 1, hasAnchor)) present.push(at);
  const current = present.indexOf(index) + 1;
  const last = present[present.length - 1] === index;
  const step = def.steps[index];
  const workspace = def.audience !== "project";
  const nextAnchor = def.steps[present[current]]?.anchor;
  const primaryLabel = workspace
    ? last ? "Got it" : nextAnchor === "workspace-usage" ? "Next: Usage" : nextAnchor === "workspace-settings" ? "Next: Settings" : "Next tip"
    : step.primary ?? (index === 0 && def.firstPrimary ? def.firstPrimary : last ? "Done" : "Next");
  const multi = present.length > 1;
  return {
    index,
    step,
    current,
    total: present.length,
    last,
    primaryLabel,
    skipLabel: multi ? (def.skipLabel ?? "Skip tour") : undefined,
  };
}

/** After "Next": the following present step, or "done" when there is none. */
export function advance(def: TourDefinition, index: number, hasAnchor: HasAnchor): number | "done" {
  const next = nextPresentStep(def.steps, index + 1, hasAnchor);
  return next < 0 ? "done" : next;
}

/** The one-shot tip due on this screen: route matches, anchor present, not dismissed, tips not ended. */
export function tipToShow(input: {
  pathname: string;
  tips: readonly TipDefinition[];
  state: GuideState;
  hasAnchor: HasAnchor;
}): TipDefinition | null {
  const { tips: progress } = input.state;
  if (progress.status === "skipped" || progress.status === "done") return null;
  const dismissed = new Set(progress.dismissed ?? []);
  return (
    input.tips.find((t) => !dismissed.has(t.id) && t.route.test(input.pathname) && input.hasAnchor(t.anchor)) ?? null
  );
}

export type CoachChoice = "explain" | "tour" | "tip" | null;

/** Only one coach mark at a time: explain mode suppresses both; a running tour wins over tips. */
export function chooseCoach(input: { explaining: boolean; tour: boolean; tip: boolean }): CoachChoice {
  if (input.explaining) return "explain";
  if (input.tour) return "tour";
  if (input.tip) return "tip";
  return null;
}

/** Remove the guide's own query parameters once they are consumed. Pure. */
export function withoutGuideParams(pathname: string, search: URLSearchParams, names: readonly string[]): string {
  const next = new URLSearchParams(search);
  for (const n of names) next.delete(n);
  const q = next.toString();
  return q ? `${pathname}?${q}` : pathname;
}
