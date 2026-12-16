/**
 * Tour stubs — slice S10 (02/54 Workspace tour, 55 Project walkthrough,
 * 56 Explain this screen).
 *
 * Tour steps and tip copy are static product copy (S10's registry), and the
 * tour's progress is client UI state that S10 keeps in localStorage per user
 * and workspace (the `guideStorageKey` pattern) — device-local. This pair is
 * the *account preference* contract that would let progress follow the person
 * across devices; `/api/account/profile` accepts only `name` today.
 */
import { readStub, writeStub } from "./define";

export type TourId = "workspace" | "projects" | "canvas" | "tips";

export interface TourProgress {
  status: "not_started" | "in_progress" | "skipped" | "done";
  /** zero-based current step */
  step: number;
  /** one-shot tips dismissed with "Got it" (tips tour only) */
  dismissed?: string[];
}

export type TourState = Record<TourId, TourProgress>;

const state = readStub(
  {
    id: "tour.state",
    kind: "read",
    summary:
      "Server-stored tour progress for one person in one workspace (per tour: not started / in progress / skipped / done, current step, dismissed tips), so a tour offered once is not offered again on another device. Until it exists, S10 reads and writes localStorage (device-local) and must say \"on this device\" where progress is shown.",
    screens: ["02", "54", "55", "56"],
    replaceWith: "account preference API — none today (/api/account/profile accepts only name); localStorage via guideStorageKey (src/components/guide/progress.ts)",
    label: "Tour progress is saved on this device only",
  },
  (_workspaceId: string, _userId: string): TourState => ({
    workspace: { status: "not_started", step: 0 },
    projects: { status: "not_started", step: 0 },
    canvas: { status: "not_started", step: 0 },
    tips: { status: "not_started", step: 0, dismissed: [] },
  })
);

const saveState = writeStub<[workspaceId: string, userId: string, tourId: TourId, patch: Partial<TourProgress>]>({
  id: "tour.saveState",
  kind: "write",
  summary:
    "Store a tour progress change for the person in the workspace (account preference). S10 writes localStorage first and calls this only once the preference API exists — never block the tour on it.",
  screens: ["02", "54", "55", "56"],
  replaceWith: "account preference API — none today; localStorage (device-local)",
  label: "Tour progress is saved on this device only",
});

export const tour = { state, saveState } as const;
