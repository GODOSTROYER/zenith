/**
 * Explain mode (56) copy: what a picked control does, keyed by its `data-tour`
 * (or `data-explain`) id, and the screen name shown in the overline
 * ("Explain · Canvas"). None of this copy is drawn except the screen labels
 * Canvas, Projects and Deployment review — it is written by S10 for owner
 * review (README.md). Each entry says what the control does and what it
 * changes; in explain mode picking it runs nothing.
 */
import type { ExplainEntry, ExplainScreen } from "../types";
import { workspaceAccessGuidance } from "./workspace-access";

export const EXPLAIN: Record<string, ExplainEntry> = {
  // F-shell — workspace top bar
  "workspace-usage": {
    title: "Usage", body: "Opens available project cost estimates, not a live cloud bill.",
  },
  "workspace-settings": {
    title: "Settings", body: "Opens settings for this workspace. What you can change depends on your role.",
  },
  "workspace-tabs": {
    title: "Workspace tabs",
    body: "Switch between Projects, Usage and Settings for this workspace. Changing tabs only changes what you see.",
  },
  "ask-gimbal": {
    title: "Ask Gimbal",
    body: "Opens Gimbal, which plans a goal as typed actions within your permissions. Opening it changes nothing in your project.",
  },
  "avatar-menu": {
    title: "Your account menu",
    body: "Find Restart workspace tour in your account menu to see workspace tips again. Opening the tour changes no project settings.",
  },
  // F-shell — project bar and toolbar
  "project-breadcrumb": {
    title: "Project",
    body: "Projects takes you back to every project in the workspace. Choose the project name to switch to another project.",
  },
  "env-pill": {
    title: "Environment",
    body: "Shows the environment the canvas and costs refer to, and lets you switch to another one. Switching changes only what you see.",
  },
  share: {
    title: "Project link",
    body: "Copy a bookmark for existing workspace members. Copying the link doesn’t grant access.",
  },
  hosting: {
    title: "Hosting",
    body: "Where this environment runs: its provider and region. It shows where hosting is changed and does not change it here.",
  },
  "view-tabs": {
    title: "Project views",
    body: "Switch between the canvas, Overview, Deploys, Logs and Metrics for this project. The environment you chose stays selected.",
  },
  cost: {
    title: "Estimated monthly cost",
    body: "The estimated monthly cost of this environment, including changes that are staged but not deployed yet. It is an estimate, not a bill.",
  },
  "add-service": {
    title: "Add service",
    body: "Opens the catalog to add a website, worker or database to this project. Adding one stages a change; nothing runs until you deploy.",
  },
  // F-canvas
  "canvas-node": {
    title: "Service card",
    body: "Each card is one part of your app, with its status and replicas. Open it to check health, settings and running costs.",
  },
  "canvas-tools": {
    title: "Canvas tools",
    body: "Zoom, fit and tidy the layout of the canvas. These change only the view, not your services.",
  },
  "gimbal-pill": {
    title: "Gimbal",
    body: "Opens Gimbal from the canvas, also with the / key. Gimbal plans a goal as typed actions within your permissions.",
  },
  "proposed-change": {
    title: "Proposed changes",
    body: "Changes staged for this environment and their estimated cost. Open it to review them; they go live only when you deploy.",
  },
  // S1 — Projects and New project
  "first-github-import": {
    title: "Import from GitHub",
    body: "Save a project name, then inspect an authorized GitHub repository and branch. Nothing deploys on import.",
  },
  "new-project": {
    title: "New project",
    body: "Starts a new project: you choose a name, then add a service. Nothing is created until you confirm.",
  },
  "project-card": {
    title: "Project card",
    body: "One project with its status, hosting and estimated monthly cost. Open it to see its canvas, services and deployments.",
  },
  "get-access": {
    title: "How to get access",
    body: workspaceAccessGuidance,
  },
  "project-name": {
    title: "Project name",
    body: "The name you’ll see for this project in Projects. Suggest a name fills in one you can still change.",
  },
  // S3 — First service and review
  "first-service-options": {
    title: "First service",
    body: "Choose where your first service comes from: a repository, a database or a container image. You review the setup and price before anything deploys.",
  },
  "review-estimate": {
    title: "Monthly estimate",
    body: "The current estimated monthly cost next to the estimate after this deployment. The figures are estimates, not a bill.",
  },
  "view-plan": {
    title: "View infrastructure plan",
    body: "Shows the resources this deployment would create or change. Viewing the plan changes nothing.",
  },
  "edit-draft": {
    title: "Edit draft",
    body: "Goes back to change the draft before you deploy. Nothing is deployed and the draft is kept.",
  },
  "deploy-service": {
    title: "Deploy service",
    body: "Starts the rollout of this draft to the environment named above. In explain mode nothing runs.",
  },
};

const ROOT_SCREENS: Record<string, ExplainScreen> = {
  "/overview": { id: "projects", label: "Projects" },
  "/projects/new": { id: "new-project", label: "New project" },
  "/usage": { id: "usage", label: "Usage" },
  "/workspace": { id: "settings", label: "Settings" },
  "/workspace/team": { id: "team", label: "Team & access" },
  "/workspace/approvals": { id: "approvals", label: "Production approvals" },
  "/workspace/audit": { id: "audit", label: "Audit log" },
  "/workspace/cloud-accounts": { id: "cloud-accounts", label: "Cloud accounts" },
  "/account": { id: "account", label: "Account" },
};

/** `/p/<slug>/<rest>` → screen. Keys are the part after the slug. */
const PROJECT_SCREENS: Record<string, ExplainScreen> = {
  "": { id: "canvas", label: "Canvas" },
  overview: { id: "overview", label: "Overview" },
  "overview/alerts": { id: "alerts", label: "Alerts and health" },
  deploys: { id: "deploys", label: "Deploys" },
  "deploys/restore": { id: "restore", label: "Restore a revision" },
  "deploys/source": { id: "source-activity", label: "Source activity" },
  logs: { id: "logs", label: "Logs" },
  metrics: { id: "metrics", label: "Metrics" },
  setup: { id: "first-service", label: "First service" },
  "setup/review": { id: "deployment-review", label: "Deployment review" },
  "setup/github": { id: "connect-github", label: "Connect GitHub" },
  "cloud-accounts": { id: "cloud-accounts", label: "Cloud accounts" },
  plan: { id: "infrastructure-plan", label: "Infrastructure plan" },
  "plan/manifest": { id: "manifest", label: "Application manifest" },
  "plan/drift": { id: "drift", label: "Infrastructure drift" },
  draft: { id: "release-draft", label: "Release draft" },
  "draft/readiness": { id: "readiness", label: "Deployment readiness" },
  settings: { id: "project-settings", label: "Project settings" },
  source: { id: "manifest", label: "Manifest" },
  security: { id: "security", label: "Security" },
  activity: { id: "activity", label: "Activity" },
};

/** Canvas panels (`/p/<slug>?panel=<name>`), PLAN §3. */
const PANEL_SCREENS: Record<string, ExplainScreen> = {
  service: { id: "service", label: "Service" },
  connection: { id: "connection", label: "Connection" },
  "add-service": { id: "add-service", label: "Add service" },
  "service-setup": { id: "service-setup", label: "Service setup" },
  review: { id: "deployment-review", label: "Deployment review" },
  domains: { id: "domains", label: "Domains" },
  "health-checks": { id: "health-checks", label: "Health checks" },
  "environment-create": { id: "environment-create", label: "New environment" },
  "environment-compare": { id: "environment-compare", label: "Compare environments" },
  incident: { id: "incident", label: "Incident" },
  recovery: { id: "recovery", label: "Recovery" },
  backups: { id: "backups", label: "Backups" },
  simulate: { id: "simulation", label: "Simulation" },
  gimbal: { id: "gimbal", label: "Gimbal" },
};

export const FALLBACK_SCREEN: ExplainScreen = { id: "screen", label: "This screen" };

/** The screen explain mode names in its overline ("Explain · Canvas"). */
export function explainScreenFor(pathname: string, search: URLSearchParams): ExplainScreen {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const root = ROOT_SCREENS[path];
  if (root) return root;

  const project = /^\/p\/[^/]+(?:\/(.*))?$/.exec(path);
  if (!project) return FALLBACK_SCREEN;
  const rest = project[1] ?? "";

  if (rest === "") {
    const panel = search.get("panel");
    if (panel && PANEL_SCREENS[panel]) return PANEL_SCREENS[panel];
    return PROJECT_SCREENS[""];
  }
  if (PROJECT_SCREENS[rest]) return PROJECT_SCREENS[rest];
  if (/^deploys\/[^/]+$/.test(rest) || /^setup\/deploy\/[^/]+$/.test(rest)) {
    return { id: "deployment", label: "Deployment" };
  }
  return FALLBACK_SCREEN;
}
