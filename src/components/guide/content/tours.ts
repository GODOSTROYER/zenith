/**
 * Multi-step tours (54 Workspace tour, 55 s4 Canvas tour) and the single-step
 * access note (54 s3). Copy marked `drawn: true` is the reference text
 * verbatim; `drawn: false` is written by S10 for owner review (README.md).
 *
 * Anchors are `data-tour` hooks; see `hooks.ts` for who places each one. A step
 * whose anchor is not on the page stays dormant and the engine skips it.
 */
import type { TourDefinition, TourStep } from "../types";

/** Usage and Settings steps are shared by the empty and populated workspace tours. */
const usageStep = (context: string): TourStep => ({
  id: "usage",
  anchor: "workspace-tabs",
  context,
  title: "Check usage",
  body: "Usage shows the estimated monthly cost of each project, so you can see where spending comes from.",
  placement: "bottom",
  drawn: false,
});

const settingsStep = (context: string): TourStep => ({
  id: "settings",
  anchor: "workspace-tabs",
  context,
  title: "Manage your workspace",
  body: "Settings is where owners invite people, set production approvals and connect cloud accounts.",
  placement: "bottom",
  drawn: false,
});

export const TOURS: TourDefinition[] = [
  {
    id: "workspace",
    route: /^\/overview$/,
    audience: "empty-workspace",
    firstPrimary: "Show me around",
    skipLabel: "Skip tour",
    steps: [
      {
        id: "new-project",
        anchor: "new-project",
        context: "Workspace",
        title: "Start your first project",
        body: "Choose a name, then add a service. You’ll see the estimated cost before anything goes live.",
        placement: "right",
        drawn: true,
      },
      usageStep("Workspace"),
      settingsStep("Workspace"),
      {
        id: "avatar-menu",
        anchor: "avatar-menu",
        context: "Workspace",
        title: "Find this tour again",
        body: "Your account, theme and Take the tour are in this menu. You can restart the tour from here at any time.",
        placement: "bottom",
        drawn: false,
      },
    ],
  },
  {
    id: "projects",
    route: /^\/overview$/,
    audience: "populated-workspace",
    skipLabel: "Skip tour",
    steps: [
      {
        id: "open-project",
        anchor: "project-card",
        context: "Projects",
        title: "Open a project",
        body: "Open a project your team shared with you to see its services and recent deployments.",
        placement: "right",
        drawn: true,
      },
      usageStep("Projects"),
      settingsStep("Projects"),
    ],
  },
  {
    id: "access",
    route: /^\/overview$/,
    audience: "viewer-without-projects",
    // single step: no skip label, primary "Got it"
    steps: [
      {
        id: "ask-owner",
        anchor: "get-access",
        context: "Workspace access",
        title: "Ask your workspace owner",
        body: "Ask them to open Share on the project and invite you with the email you used to sign in.",
        placement: "bottom",
        primary: "Got it",
        drawn: true,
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
    title: "Import your first repository",
    body: "Choose a GitHub repository and branch. Zenith inspects the code and drafts a plan for you to review; nothing deploys on import.",
    drawn: false,
  }, ...def.steps.slice(1)] };
}
