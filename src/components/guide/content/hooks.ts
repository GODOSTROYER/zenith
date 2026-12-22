/**
 * Every `data-tour` hook the guide content uses (tours, tips, explain mode),
 * who places it and on which element. `status`:
 *  - "in tree"  — present in `src/` today;
 *  - "promised" — in a foundation brief (F-shell §11, F-canvas §5, S1 brief) but not merged yet;
 *  - "missing"  — not promised anywhere; S10 requests it from the owner.
 * Until a hook is on the page, the steps and tips that use it stay dormant.
 */
export type TourHookOwner = "F-shell" | "F-canvas" | "S1" | "S3";
export type TourHookStatus = "in tree" | "promised" | "missing";

export interface TourHook {
  id: string;
  owner: TourHookOwner;
  /** the exact element that carries `data-tour="<id>"` */
  element: string;
  status: TourHookStatus;
}

export const TOUR_HOOKS: TourHook[] = [
  // F-shell
  { id: "workspace-usage", owner: "F-shell", element: "The visible Usage link in the workspace navigation", status: "in tree" },
  { id: "workspace-settings", owner: "F-shell", element: "The visible Settings link in the workspace navigation", status: "in tree" },
  { id: "workspace-tabs", owner: "F-shell", element: "The workspace tabs <nav> (Projects / Usage / Settings) in the workspace top bar — src/components/shell/workspace-tabs.tsx", status: "in tree" },
  { id: "ask-gimbal", owner: "F-shell", element: "The Ask Gimbal button in the top bar (AskGimbal variant \"button\")", status: "promised" },
  { id: "avatar-menu", owner: "F-shell", element: "The avatar button that opens the account menu, top bar right", status: "promised" },
  { id: "project-breadcrumb", owner: "F-shell", element: "The \"← Projects / <Project>\" breadcrumb in the project top bar", status: "promised" },
  { id: "env-pill", owner: "F-shell", element: "The EnvironmentPill button (dot, environment name, chevron) in the project top bar", status: "promised" },
  { id: "share", owner: "F-shell", element: "The Share button in the project top bar", status: "promised" },
  { id: "hosting", owner: "F-shell", element: "The hosting selector (provider mark + region) at the left of the project toolbar", status: "promised" },
  { id: "view-tabs", owner: "F-shell", element: "The project view tabs <nav> (Canvas / Overview / Deploys / Logs / Metrics + More)", status: "promised" },
  { id: "cost", owner: "F-shell", element: "The \"Est. $…/mo\" cost pill in the project toolbar", status: "promised" },
  { id: "add-service", owner: "F-shell", element: "The Add service button in the project toolbar", status: "promised" },
  // F-canvas
  { id: "canvas-node", owner: "F-canvas", element: "The first service node card on the canvas (the web card in 55 s4)", status: "promised" },
  { id: "canvas-tools", owner: "F-canvas", element: "The floating canvas controls column (tidy, zoom, fit) — canvas-controls.tsx root", status: "promised" },
  { id: "gimbal-pill", owner: "F-canvas", element: "The floating \"Gimbal /\" pill, bottom centre of the canvas", status: "promised" },
  { id: "proposed-change", owner: "F-canvas", element: "The proposed-change chip, bottom centre of the canvas", status: "promised" },
  // S1
  { id: "first-github-import", owner: "S1", element: "The primary Import from GitHub link in a fresh workspace on /overview", status: "in tree" },
  { id: "new-project", owner: "S1", element: "The New project button on /overview (the empty-workspace hero's button in 02/54 s1; the header button when populated)", status: "in tree" },
  { id: "project-card", owner: "S1", element: "The first project card in the /overview grid (the project card or row in 54 s2)", status: "in tree" },
  { id: "get-access", owner: "S1", element: "The \"How to get access\" button in the \"No projects in this workspace yet\" empty state on /overview (viewer without projects, 54 s3)", status: "in tree" },
  { id: "project-name", owner: "S1", element: "The Project name text input on /projects/new (03 / 55 s1)", status: "missing" },
  // S3
  { id: "first-service-options", owner: "S3", element: "The bordered list of first-service options (Import from GitHub, Add PostgreSQL, Connect Supabase, Use a Docker image) on /p/[slug]/setup — the list container, not one row", status: "missing" },
  { id: "review-estimate", owner: "S3", element: "The bordered cost rows box (Current estimate / After deployment) in the Review changes card on /p/[slug]/setup/review", status: "missing" },
  { id: "view-plan", owner: "S3", element: "The \"View infrastructure plan →\" link in the Review changes card on /p/[slug]/setup/review", status: "missing" },
  { id: "edit-draft", owner: "S3", element: "The Edit draft button under the Review changes card on /p/[slug]/setup/review", status: "missing" },
  { id: "deploy-service", owner: "S3", element: "The Deploy service primary button under the Review changes card on /p/[slug]/setup/review", status: "missing" },
];
