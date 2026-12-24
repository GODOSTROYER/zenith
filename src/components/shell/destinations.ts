/**
 * Every place the chrome can send you — one table (PLAN §3, §3a, D11).
 *
 * The top bar's workspace tabs, the Settings sub-navigation, the avatar menu,
 * the project view tabs, the project More menu and the command palette all
 * read these lists. No screen keeps its own copy of a navigation list: to add,
 * rename or move a destination, change it here.
 *
 * Workspace destinations carry an absolute `href`. Project destinations carry a
 * `seg` relative to `/p/<slug>` ("" is the canvas) and are turned into links
 * with `projectPath()` or `useProjectHref()` so the environment survives.
 */
import {
  Activity,
  AppWindow,
  Boxes,
  ChartLine,
  ClipboardCheck,
  Cloud,
  Code2,
  Compass,
  FileCode2,
  FolderKanban,
  Gauge,
  GitBranch,
  History,
  LayoutGrid,
  Layers,
  Mail,
  MapPin,
  Network,
  Package,
  Puzzle,
  Radar,
  Rocket,
  ScrollText,
  Server,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tag,
  UserRound,
  Users,
  Workflow,
  type LucideIcon,
} from "lucide-react";

/**
 * Which paths select an entry, compared whole segment by whole segment so
 * `/platform/sources` never selects `/platform/source`.
 *
 * - `"exact"`   — only the entry's own path.
 * - `"section"` — the entry's own path and everything under it.
 * - `string[]`  — any of these paths and everything under them (absolute for
 *                 workspace entries, segments for project entries).
 */
export type DestinationMatch = "exact" | "section" | readonly string[];

interface DestinationBase {
  /** stable id: data-attributes, tests and palette keys use it */
  id: string;
  /** sentence-case label, as drawn */
  label: string;
  icon: LucideIcon;
  match: DestinationMatch;
  /** one line for menus and the palette */
  description?: string;
}

export interface WorkspaceDestination extends DestinationBase {
  href: string;
  seg?: undefined;
}

export interface ProjectDestination extends DestinationBase {
  /** path under `/p/<slug>`; "" is the canvas */
  seg: string;
  href?: undefined;
  /**
   * Set when the destination lives outside `/p/<slug>`: its absolute link for
   * one project. Links built from it carry no environment. Use
   * `projectEntryHref()` rather than reading `seg` directly.
   */
  outside?: (slug: string) => string;
}

export type Destination = WorkspaceDestination | ProjectDestination;

export interface DestinationGroup {
  id: string;
  label: string;
  items: readonly WorkspaceDestination[];
}

/* ------------------------------ workspace level ----------------------------- */

/** The three centre tabs of the workspace top bar (01, 02, 06). */
export const WORKSPACE_TABS: readonly WorkspaceDestination[] = [
  { id: "projects", label: "Projects", href: "/overview", icon: LayoutGrid, match: ["/overview"] },
  { id: "usage", label: "Usage", href: "/usage", icon: ChartLine, match: "section" },
  {
    id: "settings",
    label: "Settings",
    href: "/workspace",
    icon: Settings,
    // Every Settings sub-page keeps the Settings tab selected.
    match: ["/workspace", "/integrations", "/platform"],
  },
];

/** The Settings sub-navigation (left column on desktop, scroller on phones). */
export const SETTINGS_NAV: readonly DestinationGroup[] = [
  {
    id: "workspace",
    label: "Workspace",
    items: [
      { id: "team", label: "Team & access", href: "/workspace/team", icon: Users, match: "section", description: "Members, roles and invitations" },
      { id: "approvals", label: "Production approvals", href: "/workspace/approvals", icon: ShieldCheck, match: "section", description: "Who approves production changes" },
      { id: "audit", label: "Audit log", href: "/workspace/audit", icon: History, match: "section", description: "Every change, who made it and when" },
      { id: "cloud-accounts", label: "Cloud accounts", href: "/workspace/cloud-accounts", icon: Cloud, match: "section", description: "Where projects are hosted" },
    ],
  },
  {
    id: "integrations",
    label: "Integrations",
    items: [
      { id: "integrations", label: "Integrations", href: "/integrations", icon: Puzzle, match: "section", description: "Connected tools and webhooks" },
      { id: "plugins", label: "Plugins", href: "/platform/plugins", icon: Package, match: "section", description: "Installed platform plugins" },
      { id: "repositories", label: "Repository connections", href: "/platform/source", icon: GitBranch, match: "section", description: "Source repositories Zenith can read" },
    ],
  },
  {
    id: "platform",
    label: "Platform",
    items: [
      { id: "operations", label: "Operations", href: "/platform", icon: Gauge, match: ["/platform", "/platform/operations", "/platform/deployments"], description: "Running and recent platform operations" },
      { id: "environments", label: "Environments", href: "/platform/environments", icon: Layers, match: "section", description: "Every environment in the workspace" },
      { id: "readiness", label: "Readiness", href: "/platform/readiness", icon: ClipboardCheck, match: "section", description: "Checks before production" },
      { id: "runbooks", label: "Runbooks", href: "/platform/runbooks", icon: ScrollText, match: "section", description: "Saved operational procedures" },
      { id: "runners", label: "Runners and machines", href: "/platform/runners", icon: Server, match: "section", description: "Where deployments run" },
      { id: "standing-grants", label: "Standing grants", href: "/platform/standing-grants", icon: ShieldCheck, match: "section", description: "Pre-approved access" },
      { id: "placement", label: "Placement", href: "/platform/placement", icon: MapPin, match: "section", description: "Where new environments land" },
      { id: "policy", label: "Workspace policy", href: "/platform/settings", icon: SlidersHorizontal, match: "section", description: "Limits and rules for every project" },
      { id: "releases", label: "Releases", href: "/platform/releases", icon: Tag, match: "section", description: "Release trains and their approvals" },
      { id: "connections", label: "Cloud connections", href: "/platform/connections", icon: Network, match: "section", description: "Provider connections and their health" },
    ],
  },
  {
    id: "gimbal",
    label: "Gimbal",
    items: [
      { id: "repository-analysis", label: "Repository analysis", href: "/platform/coding-agent", icon: Sparkles, match: "section", description: "Gimbal's analysis of your code" },
    ],
  },
];

/** Every Settings sub-page, flattened in display order. */
export const SETTINGS_PAGES: readonly WorkspaceDestination[] = SETTINGS_NAV.flatMap((group) => group.items);

/**
 * Avatar menu links (theme choice and sign out are controls, not destinations,
 * and live in the menu itself).
 */
export const AVATAR_MENU: readonly WorkspaceDestination[] = [
  { id: "account", label: "Account", href: "/account", icon: UserRound, match: "section", description: "Name, password, sessions, your data" },
  { id: "invitations", label: "Your invitations", href: "/invite", icon: Mail, match: "section", description: "Invitations addressed to your email" },
  { id: "apps", label: "Hosted apps", href: "/apps", icon: AppWindow, match: "section", description: "Private apps published from this workspace" },
  { id: "tour", label: "Take the tour", href: "/guide", icon: Compass, match: "section", description: "Gimbal's setup and screen guide" },
];

/* ------------------------------- project level ------------------------------ */

/** The view tabs of the project toolbar (05, 07–10). */
export const PROJECT_VIEWS: readonly ProjectDestination[] = [
  { id: "canvas", label: "Canvas", seg: "", icon: Workflow, match: "exact", description: "Services and how they connect" },
  { id: "overview", label: "Overview", seg: "overview", icon: FolderKanban, match: "section", description: "Health, instances, cost and the latest release" },
  { id: "deploys", label: "Deploys", seg: "deploys", icon: Rocket, match: "section", description: "Every deployment and what it changed" },
  { id: "logs", label: "Logs", seg: "logs", icon: ScrollText, match: "section", description: "Events by release, service and severity" },
  { id: "metrics", label: "Metrics", seg: "metrics", icon: ChartLine, match: "section", description: "Traffic, latency and resource use" },
];

/** The trailing ⋯ menu of the view tabs: project destinations with no tab (D11). */
export const PROJECT_MORE: readonly ProjectDestination[] = [
  { id: "manifest", label: "Manifest", seg: "source", icon: FileCode2, match: "section", description: "The project's infrastructure source" },
  { id: "security", label: "Security", seg: "security", icon: ShieldCheck, match: "section", description: "Findings and how to resolve them" },
  // The project's trail is the workspace audit log filtered to it; the old
  // `/p/<slug>/activity` route redirects there.
  { id: "activity", label: "Activity", seg: "activity", outside: projectAuditHref, icon: Activity, match: "section", description: "Who changed what in this project" },
  { id: "project-settings", label: "Project settings", seg: "settings", icon: Settings, match: "section", description: "Environments, secrets, connections" },
];

/**
 * Project screens the design replaces but that still own controls no new
 * screen has (D16), so they are not redirected yet: detaching a repository and
 * staging a commit (Repository); comparing any two revisions, loading one into
 * the working copy and promoting any revision (Revisions); deleting an alert
 * rule and per-channel delivery results (Observe). They have no tab and no More
 * entry; the command palette and their own URLs still reach them. Navigator is
 * gone: `/p/<slug>/navigator` redirects to the Gimbal panel.
 */
export const PROJECT_LEGACY: readonly ProjectDestination[] = [
  { id: "repository", label: "Repository", seg: "repository", icon: Code2, match: "section" },
  { id: "revisions", label: "Revisions", seg: "revisions", icon: GitBranch, match: "section" },
  { id: "observe", label: "Observe", seg: "observe", icon: Radar, match: "section" },
];

/** Workspace screens only the palette lists (they are reached from page content). */
export const WORKSPACE_EXTRA: readonly WorkspaceDestination[] = [
  { id: "new-project", label: "New project", href: "/projects/new", icon: Boxes, match: "exact", description: "Create a project" },
];

/* ---------------------------------- helpers --------------------------------- */

/** `/p/<slug>` + segment, with the slug encoded. */
export function projectPath(slug: string, seg = ""): string {
  const base = `/p/${encodeURIComponent(slug)}`;
  return seg ? `${base}/${seg.replace(/^\/+/, "")}` : base;
}

/** One project's activity: the workspace audit log, filtered to it (44). */
export function projectAuditHref(slug: string): string {
  return `/workspace/audit?project=${encodeURIComponent(slug)}`;
}

/**
 * The link for a project destination: `/p/<slug>/<seg>`, or its own absolute
 * link when it lives outside the project (`outside`). `env` is added only to
 * links inside the project.
 */
export function projectEntryHref(entry: ProjectDestination, slug: string, env?: string): string {
  if (entry.outside) return entry.outside(slug);
  const path = projectPath(slug, entry.seg);
  return env ? `${path}?env=${encodeURIComponent(env)}` : path;
}

/** The project slug of a pathname, or undefined outside `/p/<slug>`. */
export function projectSlugOf(pathname: string | null | undefined): string | undefined {
  const raw = /^\/p\/([^/?#]+)/.exec(pathname ?? "")?.[1];
  if (!raw) return undefined;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Strip query and hash, and a trailing slash (but keep "/"). */
function cleanPath(path: string): string {
  const bare = path.split(/[?#]/, 1)[0] || "/";
  return bare.length > 1 ? bare.replace(/\/+$/, "") : bare;
}

/** True when `pathname` is `base` or lies under it, by whole segments. */
export function underPath(pathname: string, base: string): boolean {
  const path = cleanPath(pathname);
  const root = cleanPath(base);
  if (root === "/") return path === "/";
  return path === root || path.startsWith(`${root}/`);
}

/**
 * Whether `entry` is the current destination for `pathname`. Project entries
 * resolve against the project in the pathname, so the same table serves every
 * project.
 */
export function isActive(pathname: string | null | undefined, entry: Destination): boolean {
  const path = cleanPath(pathname ?? "");
  let own: string;
  let resolve: (target: string) => string;
  if (entry.href !== undefined) {
    own = cleanPath(entry.href);
    resolve = (target) => cleanPath(target);
  } else {
    const base = /^\/p\/[^/]+/.exec(path)?.[0];
    if (!base) return false;
    own = entry.seg ? `${base}/${entry.seg}` : base;
    resolve = (target) => (target ? `${base}/${target.replace(/^\/+/, "")}` : base);
  }
  if (entry.match === "exact") return path === own;
  if (entry.match === "section") return underPath(path, own);
  return entry.match.some((target) => {
    const resolved = resolve(target);
    // A bare project root in a match list selects only the root itself.
    if (entry.seg !== undefined && !target) return path === resolved;
    return underPath(path, resolved);
  });
}

/** The most specific entry of `list` that is active, if any. */
export function activeEntry<T extends Destination>(pathname: string | null | undefined, list: readonly T[]): T | undefined {
  // Several entries can match one path (Operations lists "/platform" while
  // Environments owns "/platform/environments"); the most specific own path
  // wins, and list order breaks ties.
  let best: T | undefined;
  let bestLength = -1;
  for (const entry of list) {
    if (!isActive(pathname, entry)) continue;
    const length = (entry.href ?? entry.seg ?? "").length;
    if (length > bestLength) {
      best = entry;
      bestLength = length;
    }
  }
  return best;
}
