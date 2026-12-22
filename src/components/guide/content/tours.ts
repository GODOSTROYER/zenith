/**
 * Multi-step tours (54 Workspace tour, 55 s4 Canvas tour) and the single-step
 * access note (54 s3). Copy marked `drawn: true` is the reference text
 * verbatim; `drawn: false` is written by S10 for owner review (README.md).
 *
 * Anchors are `data-tour` hooks; see `hooks.ts` for who places each one. A step
 * whose anchor is not on the page stays dormant and the engine skips it.
 */
import type { TourDefinition, TourStep } from "../types";
import { workspaceAccessGuidance } from "./workspace-access";

/** Navigation tips explain the named tab; reading a tip does not open the tab. */
const usageStep: TourStep = {
  id: "usage", anchor: "workspace-usage", context: "Workspace tour", title: "Read project estimates",
  body: "Usage compares the monthly estimates available for your projects. An estimate isn’t a cloud bill.",
  placement: "bottom", drawn: false,
};
const settingsStep: TourStep = {
  id: "settings", anchor: "workspace-settings", context: "Workspace tour", title: "Find workspace settings",
  body: "Find workspace members and cloud account settings here. What you can change depends on your role.",
  placement: "bottom", drawn: false,
};

export const TOURS: TourDefinition[] = [
  {
    id: "workspace", route: /^\/overview$/, audience: "empty-workspace", skipLabel: "Skip tour",
    steps: [
      {
        id: "new-project", anchor: "new-project", context: "Workspace tour",
        title: "Start with an empty project",
        body: "Saving a name creates an empty project. A workspace admin can connect GitHub later.",
        placement: "right", drawn: false,
      },
      usageStep, settingsStep,
    ],
  },
  {
    id: "projects", route: /^\/overview$/, audience: "populated-workspace", skipLabel: "Skip tour",
    steps: [
      {
        id: "open-project", anchor: "project-card", context: "Workspace tour",
        title: "Open a project",
        body: "Open a workspace project to see its services and recorded deployments.",
        placement: "right", drawn: false,
      },
      usageStep, settingsStep,
    ],
  },
  {
    id: "access", route: /^\/overview$/, audience: "viewer-without-projects",
    steps: [
      {
        id: "ask-owner", anchor: "get-access", context: "Workspace tour",
        title: "Project access comes from your workspace",
        body: workspaceAccessGuidance,
        placement: "bottom", primary: "Got it", drawn: false,
      },
    ],
  },
  {
    id: "canvas",
    route: /^\/p\/[^/]+$/,
    audience: "project",
    skipLabel: "Skip tour",
    steps: [
      {
        id: "service-card",
        anchor: "canvas-node",
        context: "Canvas",
        title: "Start with a service",
        body: "Each card is one part of your app. Open a card to check its health, settings and running costs.",
        placement: "right",
        drawn: true,
      },
      {
        id: "gimbal",
        anchor: "gimbal-pill",
        context: "Canvas",
        title: "Ask Gimbal",
        body: "Describe a goal and Gimbal plans it as typed actions, within your permissions. Press / to open it from the canvas.",
        placement: "top",
        drawn: false,
      },
      {
        id: "add-service",
        anchor: "add-service",
        context: "Canvas",
        title: "Add a service",
        body: "Add a website, worker or database from here. The estimated monthly cost beside it includes changes you have not deployed yet.",
        placement: "bottom",
        drawn: false,
      },
      {
        id: "environment",
        anchor: "env-pill",
        context: "Canvas",
        title: "Switch environments",
        body: "The canvas shows one environment at a time. Use this pill to switch to another one or create a new one.",
        placement: "bottom",
        drawn: false,
      },
    ],
  },
];


/** Use the action the empty workspace actually rendered. Distinct anchors make
 * the coach mark remeasure after a role or workspace switch. Keep step zero
 * stable so switching modes does not reset or inflate saved tour progress. */
export function tourForWorkspaceEntry(def: TourDefinition | undefined, anchors: ReadonlySet<string>): TourDefinition | undefined {
  if (def?.id !== "workspace") return def;
  const first = def.steps[0];
  if (!anchors.has("first-github-import")) return anchors.has(first.anchor) ? def : undefined;
  return { ...def, steps: [{
    ...first,
    anchor: "first-github-import",
    placement: "bottom", // Leave the adjacent four-step workflow illustration and hero links visible.
    title: "Import starts a draft",
    body: "Choose a repository and branch. Review what Zenith finds; nothing deploys on import.",
    drawn: false,
  }, ...def.steps.slice(1)] };
}
