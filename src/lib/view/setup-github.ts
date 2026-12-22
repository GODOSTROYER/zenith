/**
 * 33 Connect GitHub — the screen model (pure).
 *
 * Inputs are what the page can actually read: the caller's workspace role
 * (`boot.role`), whether sign-in is configured (`boot.auth.configured`), the
 * real `GET /api/platform/v1/github/binding` answer (admin-only, so `null`
 * for everyone else). Render a generic card when workspace bindings are not
 * available, rather than inventing an installation or repositories.
 *
 * Sign-in GitHub is not this: this screen is the repository GitHub App
 * (docs/github-auth.md).
 */

export type SetupGithubRole = "admin" | "editor" | "viewer" | null;

/** The browser-safe binding projection `GET …/github/binding` returns (subset). */
export interface GithubBindingSummary {
  bindingId: string;
  owner: string;
  repo: string;
  repositoryId: number;
  version: number;
  state: "connected" | "revoked";
  revokedReason?: "user_unbind" | "installation_deleted" | "installation_suspended" | "repositories_removed";
}

export type GithubBindingRead =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; appConfigured: boolean; bindings: GithubBindingSummary[]; hasMore?: boolean };

export type SetupGithubStep = "authorize" | "choose";

export type SetupGithubState =
  | "loading"
  | "error"
  | "not-configured"
  | "restricted"
  | "no-repositories"
  | "authorize"
  | "choose";

export interface SetupGithubAccount {
  name: string;
  /** "GitHub organization" / "GitHub user"; "GitHub account" when only bindings are known (no account type) */
  typeLabel: string;
  repositoryCount: number;
  /** "2 repositories"; "50+ repositories" when the binding list has more pages */
  countLabel: string;
}

export interface SetupGithubPermission {
  id: "read" | "installation";
  title: string;
  detail: string;
}

export interface SetupGithubRepositoryOption {
  bindingId: string;
  fullName: string;
  disabled: boolean;
  /** "access revoked" etc. — appended to the option label */
  note?: string;
  /** Safe, human-readable explanation for this unavailable workspace binding. */
  accessNotice?: string;
}

export interface SetupGithubModel {
  state: SetupGithubState;
  step: SetupGithubStep;
  isAdmin: boolean;
  /** null while the binding read is loading or failed */
  account: SetupGithubAccount | null;
  permissions: SetupGithubPermission[];
  authorize: { enabled: boolean; reason?: string };
  /** step 2 repository options (real bindings only) */
  repositories: SetupGithubRepositoryOption[];
  /** true when the workspace has connected repositories (step 2 is reachable) */
  canChoose: boolean;
  /** a one-line note about repositories whose access was revoked */
  revokedNote?: string;
  errorMessage?: string;
}

/** One source-first entry point for users who have not chosen a project. */
export const GITHUB_PROJECT_IMPORT_HREF = "/projects/new?source=github";

export const NON_ADMIN_REASON = "Ask a workspace admin to connect GitHub.";
export const NOT_CONFIGURED_TITLE = "GitHub App isn't configured on this Zenith installation";
export const NOT_CONFIGURED_REASON = "The GitHub App isn't configured on this Zenith installation.";
export const SHIELD_NOTE = "Zenith can't make changes to your code.";
const INSTALLATION_PERMISSION: SetupGithubPermission = {
  id: "installation",
  title: "Receive installation changes",
  detail: "Keep repository access in sync. Automatic deployment on pushes is not connected.",
};

/** Same rule as `p/[slug]/repository`: an admin, or anyone on an install without sign-in where no role is resolved. */
export function isWorkspaceAdmin(role: SetupGithubRole, authConfigured: boolean): boolean {
  return role === "admin" || (!authConfigured && role === null);
}

/** "1 repository" / "2 repositories" / "50+ repositories". */
export function repositoryCountLabel(count: number, more = false): string {
  return `${count}${more ? "+" : ""} ${count === 1 && !more ? "repository" : "repositories"}`;
}

/** "Only team/a and team/b." — the read permission's detail, from the repositories actually granted. */
export function repositoryScopeSentence(names: readonly string[], more = false): string {
  if (names.length === 0) return "Only the repositories you choose on GitHub.";
  if (names.length === 1 && !more) return `Only ${names[0]}.`;
  if (names.length <= 3 && !more) return `Only ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}.`;
  const shown = names.slice(0, 2);
  const rest = names.length - shown.length;
  return `Only ${shown.join(", ")} and ${rest}${more ? "+" : ""} more.`;
}

export function parseSetupGithubStep(value: string | null | undefined): SetupGithubStep | undefined {
  return value === "authorize" || value === "choose" ? value : undefined;
}

/**
 * A `?returnTo=` value this page may link back to: a same-origin path inside
 * the same project (`/p/<slug>` or below). Anything else — another origin, a
 * protocol-relative `//host`, another project, a backslash trick — is dropped.
 */
export function safeReturnTo(value: string | null | undefined, slug: string): string | undefined {
  if (!value || !slug || !value.startsWith("/") || value.startsWith("//") || /[\\\s]/.test(value)) return undefined;
  let url: URL;
  try {
    url = new URL(value, "http://zenith.invalid");
  } catch {
    return undefined;
  }
  if (url.origin !== "http://zenith.invalid") return undefined;
  const base = `/p/${slug}`;
  if (url.pathname !== base && !url.pathname.startsWith(`${base}/`)) return undefined;
  return `${url.pathname}${url.search}`;
}

const REVOKED_WHY: Record<NonNullable<GithubBindingSummary["revokedReason"]>, string> = {
  user_unbind: "the workspace connection was disconnected",
  installation_deleted: "the GitHub App was uninstalled",
  installation_suspended: "the GitHub App installation is suspended",
  repositories_removed: "it was removed from the GitHub App installation",
};

function fullName(binding: GithubBindingSummary): string {
  return `${binding.owner}/${binding.repo}`;
}

/** Never infer a reason or actor from a missing or unfamiliar stored reason. */
function unavailableNotice(binding: GithubBindingSummary): string {
  const why = binding.revokedReason && Object.hasOwn(REVOKED_WHY, binding.revokedReason)
    ? REVOKED_WHY[binding.revokedReason]
    : undefined;
  return why
    ? `Access to ${fullName(binding)} is no longer available: ${why}.`
    : `Access to ${fullName(binding)} is no longer available.`;
}

/** Selected-source warnings and unrelated workspace notices are not interchangeable. */
export function githubAccessNotices(repositories: readonly SetupGithubRepositoryOption[], selectedBindingId: string) {
  const unavailable = repositories.filter(row => row.disabled);
  const selected = unavailable.find(row => row.bindingId === selectedBindingId);
  const notice = (row: SetupGithubRepositoryOption) => row.accessNotice ?? `Access to ${row.fullName} is no longer available.`;
  return {
    ...(selected ? { selected: notice(selected) } : {}),
    other: unavailable.filter(row => row.bindingId !== selectedBindingId).map(notice),
  };
}

/** The owner most of the connected repositories belong to (ties: alphabetical). */
function primaryOwner(connected: readonly GithubBindingSummary[]): string {
  const counts = new Map<string, number>();
  for (const b of connected) counts.set(b.owner, (counts.get(b.owner) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
}

export interface SetupGithubInput {
  role: SetupGithubRole;
  authConfigured: boolean;
  /** `null` when the page did not read bindings (non-admins: the route is admin-only) */
  binding: GithubBindingRead | null;
  requestedStep?: SetupGithubStep;
}

export function setupGithubModel(input: SetupGithubInput): SetupGithubModel {
  const isAdmin = isWorkspaceAdmin(input.role, input.authConfigured);
  const permissionPreview: SetupGithubPermission[] = [
    { id: "read", title: "Read code and branches", detail: repositoryScopeSentence([]) },
    INSTALLATION_PERMISSION,
  ];
  const base = {
    isAdmin,
    repositories: [] as SetupGithubRepositoryOption[],
    canChoose: false,
    step: "authorize" as SetupGithubStep,
  };

  if (!isAdmin) {
    return {
      ...base,
      state: "restricted",
      account: null,
      permissions: permissionPreview,
      authorize: { enabled: false, reason: NON_ADMIN_REASON },
    };
  }

  const read = input.binding;
  if (!read || read.status === "loading") {
    return { ...base, state: "loading", account: null, permissions: permissionPreview, authorize: { enabled: false, reason: "Checking GitHub access…" } };
  }
  if (read.status === "error") {
    return {
      ...base,
      state: "error",
      account: null,
      permissions: permissionPreview,
      authorize: { enabled: false, reason: "GitHub access could not be read. Retry first." },
      errorMessage: read.message,
    };
  }
  if (!read.appConfigured) {
    return {
      ...base,
      state: "not-configured",
      account: null,
      permissions: permissionPreview,
      authorize: { enabled: false, reason: NOT_CONFIGURED_REASON },
    };
  }

  const repositories: SetupGithubRepositoryOption[] = read.bindings.map((b) => ({
    bindingId: b.bindingId,
    fullName: fullName(b),
    disabled: b.state !== "connected",
    ...(b.state !== "connected" ? { note: "access revoked", accessNotice: unavailableNotice(b) } : {}),
  }));
  const connected = read.bindings.filter((b) => b.state === "connected");
  const revoked = read.bindings.filter((b) => b.state !== "connected");
  const revokedNote = revoked.length
    ? revoked.length === 1
      ? unavailableNotice(revoked[0])
      : `Access to ${revoked.length} repositories is no longer available. Review your GitHub App repository access.`
    : undefined;

  if (connected.length === 0) {
    return {
      ...base,
      state: "no-repositories",
      account: null,
      permissions: permissionPreview,
      authorize: { enabled: true },
      repositories,
      ...(revokedNote ? { revokedNote } : {}),
    };
  }

  const names = connected.map(fullName);
  const more = Boolean(read.hasMore);
  const step: SetupGithubStep = input.requestedStep === "authorize" ? "authorize" : "choose";
  return {
    state: step,
    step,
    isAdmin,
    canChoose: true,
    account: {
      name: primaryOwner(connected),
      typeLabel: "GitHub account",
      repositoryCount: connected.length,
      countLabel: repositoryCountLabel(connected.length, more),
    },
    permissions: [{ id: "read", title: "Read code and branches", detail: repositoryScopeSentence(names, more) }, INSTALLATION_PERMISSION],
    authorize: { enabled: true },
    repositories,
    ...(revokedNote ? { revokedNote } : {}),
  };
}

/* ------------------------------ step 2: build check ------------------------------ */

/** Structural subset of `BuildCandidate` (`components/sources/repository-picker`). */
export interface BuildCandidateLike {
  root: string;
  strategy: string;
  dockerfile?: string;
  language?: string;
  needsDockerfile?: boolean;
  note: string;
}

export interface InspectionLike {
  owner: string;
  repo: string;
  commitSha: string;
  candidates: BuildCandidateLike[];
  selected?: BuildCandidateLike;
  plan?: { needsAppChoice: boolean; root?: string };
}

export interface BuildCheck {
  tone: "ok" | "warn" | "info";
  title: string;
  detail: string;
  /** A candidate can be imported into the draft; this is not a successful build. */
  ready: boolean;
  /** several apps were found and none is chosen: show the app-folder choice */
  needsRoot: boolean;
  /** the chosen candidate, when there is one */
  candidate?: BuildCandidateLike;
}

/** The chosen candidate: the inspection's own selection, else the only one. */
export function chosenCandidate(inspection: InspectionLike): BuildCandidateLike | undefined {
  // An explicitly inspected folder cannot borrow its only child's Dockerfile.
  const root = inspection.plan?.root;
  if (root !== undefined) return inspection.candidates.find(c => c.root === root);
  return inspection.selected ?? (inspection.candidates.length === 1 ? inspection.candidates[0] : undefined);
}

/** What the short build-check result under the branch says. */
export function buildCheck(inspection: InspectionLike): BuildCheck {
  if (inspection.plan?.needsAppChoice) return {
    tone: "info", title: "Choose an app folder", detail: "This repository contains independent apps. Choose one to review before importing.",
    ready: false, needsRoot: true,
  };
  const candidate = chosenCandidate(inspection);
  const short = inspection.commitSha.slice(0, 7);
  if (!candidate) {
    if (inspection.plan?.root !== undefined) return {
      tone: "warn", title: "No build found in this app", detail: "Check another app folder or add a Dockerfile here. A nested app’s build does not apply to this folder.",
      ready: false, needsRoot: false,
    };
    if (inspection.candidates.length > 1)
      return {
        tone: "info",
        title: `${inspection.candidates.length} apps found`,
        detail: "Choose which folder Zenith should build.",
        ready: false,
        needsRoot: true,
      };
    return {
      tone: "warn",
      title: "No build found",
      detail: `Zenith found no Dockerfile or supported app at commit ${short}. Add a Dockerfile to the branch, then check again.`,
      ready: false,
      needsRoot: false,
    };
  }
  const where = candidate.root ? ` in ${candidate.root}` : "";
  const language = candidate.language ? `${candidate.language} · ` : "";
  if (candidate.strategy === "dockerfile" && candidate.dockerfile && !candidate.needsDockerfile)
    return {
      tone: "ok",
      title: "Dockerfile detected",
      detail: `${language}${candidate.dockerfile}${where} at commit ${short}.`,
      ready: true,
      needsRoot: false,
      candidate,
    };
  return {
    tone: "warn",
    title: "Needs a Dockerfile",
    detail: `${language}${candidate.note} Add a Dockerfile${where} before the first deploy.`,
    ready: true,
    needsRoot: false,
    candidate,
  };
}

/** The draft service's name: the app folder's last segment, else the repository name. */
export function serviceNameFor(repo: string, root: string): string {
  const leaf = root.replace(/\/+$/, "").split("/").filter(Boolean).pop();
  return leaf && leaf !== "." ? leaf : repo;
}

/** Why "Continue" is off on step 2, or undefined when it can run. */
export function continueBlockedReason(input: {
  bindingId: string | undefined;
  branch: string | undefined;
  check: BuildCheck | undefined;
  checking: boolean;
}): string | undefined {
  if (!input.bindingId) return "Choose a repository first.";
  if (!input.branch) return "Choose a branch first.";
  if (input.checking) return "Checking the build…";
  if (!input.check) return "Check how Zenith will build this branch first.";
  if (input.check.needsRoot) return "Choose which app folder to build.";
  if (!input.check.ready) return "Add a Dockerfile to the branch, then check again.";
  return undefined;
}
