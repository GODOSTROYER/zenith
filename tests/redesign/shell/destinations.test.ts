import { describe, expect, it } from "vitest";
import {
  activeEntry,
  AVATAR_MENU,
  isActive,
  PROJECT_LEGACY,
  PROJECT_MORE,
  PROJECT_VIEWS,
  projectAuditHref,
  projectEntryHref,
  projectPath,
  projectSlugOf,
  SETTINGS_NAV,
  SETTINGS_PAGES,
  WORKSPACE_EXTRA,
  WORKSPACE_TABS,
  type Destination,
} from "@/components/shell/destinations";

const byId = <T extends Destination>(list: readonly T[], id: string): T => {
  const entry = list.find((e) => e.id === id);
  if (!entry) throw new Error(`no ${id}`);
  return entry;
};

describe("isActive", () => {
  it("matches whole segments, never a prefix of a segment", () => {
    const repos = byId(SETTINGS_PAGES, "repositories"); // /platform/source
    expect(isActive("/platform/source", repos)).toBe(true);
    expect(isActive("/platform/source/github", repos)).toBe(true);
    expect(isActive("/platform/sources", repos)).toBe(false);
    expect(isActive("/platform/source-export", repos)).toBe(false);
    const manifest = byId(PROJECT_MORE, "manifest"); // seg "source"
    expect(isActive("/p/atlas/source", manifest)).toBe(true);
    expect(isActive("/p/atlas/source-export", manifest)).toBe(false);
  });

  it("ignores the query, the hash and a trailing slash", () => {
    const usage = byId(WORKSPACE_TABS, "usage");
    expect(isActive("/usage/?range=30d", usage)).toBe(true);
    expect(isActive("/usage#top", usage)).toBe(true);
    expect(isActive("/usages", usage)).toBe(false);
    expect(isActive(null, usage)).toBe(false);
    expect(isActive(undefined, usage)).toBe(false);
  });

  it("keeps the Settings tab selected on every Settings sub-page", () => {
    const settings = byId(WORKSPACE_TABS, "settings");
    for (const path of ["/workspace", "/workspace/team", "/integrations", "/platform/runners", "/platform/plugins"]) {
      expect(isActive(path, settings), path).toBe(true);
    }
    expect(isActive("/workspaces", settings)).toBe(false);
    expect(isActive("/overview", settings)).toBe(false);
  });

  it("selects Projects only on /overview and its sub-pages", () => {
    const projects = byId(WORKSPACE_TABS, "projects");
    expect(isActive("/overview", projects)).toBe(true);
    expect(isActive("/overview/new", projects)).toBe(true);
    expect(isActive("/p/atlas", projects)).toBe(false);
  });

  it("selects the project Canvas tab on the project root only", () => {
    const canvas = byId(PROJECT_VIEWS, "canvas");
    expect(isActive("/p/atlas", canvas)).toBe(true);
    expect(isActive("/p/atlas/", canvas)).toBe(true);
    expect(isActive("/p/atlas?env=prod&panel=gimbal", canvas)).toBe(true);
    expect(isActive("/p/atlas/overview", canvas)).toBe(false);
    expect(isActive("/p/atlas/security", canvas)).toBe(false);
  });

  it("selects a project section for every route under it, in any project", () => {
    const overview = byId(PROJECT_VIEWS, "overview");
    expect(isActive("/p/atlas/overview", overview)).toBe(true);
    expect(isActive("/p/atlas/overview/alerts", overview)).toBe(true);
    expect(isActive("/p/borealis/overview", overview)).toBe(true);
    expect(isActive("/p/atlas/overviews", overview)).toBe(false);
    // A workspace route is never a project destination.
    expect(isActive("/overview", overview)).toBe(false);
  });
});

describe("activeEntry", () => {
  it("finds the current tab, or none", () => {
    expect(activeEntry("/usage/billing", WORKSPACE_TABS)?.id).toBe("usage");
    expect(activeEntry("/account", WORKSPACE_TABS)).toBeUndefined();
    expect(activeEntry("/p/atlas/deploys/dep_1", PROJECT_VIEWS)?.id).toBe("deploys");
    expect(activeEntry("/p/atlas/security", PROJECT_VIEWS)).toBeUndefined();
    expect(activeEntry("/p/atlas/security", PROJECT_MORE)?.id).toBe("security");
    expect(activeEntry("/p/atlas/settings/secrets", PROJECT_MORE)?.id).toBe("project-settings");
  });

  it("selects the most specific Settings page", () => {
    expect(activeEntry("/workspace/team", SETTINGS_PAGES)?.id).toBe("team");
    expect(activeEntry("/platform/plugins", SETTINGS_PAGES)?.id).toBe("plugins");
    expect(activeEntry("/platform", SETTINGS_PAGES)?.id).toBe("operations");
    expect(activeEntry("/platform/operations/op_1", SETTINGS_PAGES)?.id).toBe("operations");
  });

  // Operations lists "/platform", so it also matches every /platform/** page;
  // the most specific entry has to win.
  it("selects the Platform page itself, not Operations, on a Platform sub-page", () => {
    expect(activeEntry("/platform/environments", SETTINGS_PAGES)?.id).toBe("environments");
    expect(activeEntry("/platform/runners", SETTINGS_PAGES)?.id).toBe("runners");
    expect(activeEntry("/platform/coding-agent", SETTINGS_PAGES)?.id).toBe("repository-analysis");
    expect(activeEntry("/platform", SETTINGS_PAGES)?.id).toBe("operations");
    expect(activeEntry("/platform/operations/op-1", SETTINGS_PAGES)?.id).toBe("operations");
  });
});

describe("projectPath / projectSlugOf", () => {
  it("builds project paths with an encoded slug", () => {
    expect(projectPath("atlas")).toBe("/p/atlas");
    expect(projectPath("atlas", "")).toBe("/p/atlas");
    expect(projectPath("atlas", "deploys")).toBe("/p/atlas/deploys");
    expect(projectPath("atlas", "/deploys")).toBe("/p/atlas/deploys");
    expect(projectPath("a b/c", "logs")).toBe("/p/a%20b%2Fc/logs");
  });

  it("reads the slug back, decoded", () => {
    expect(projectSlugOf("/p/atlas")).toBe("atlas");
    expect(projectSlugOf("/p/atlas/deploys/dep_1?env=prod")).toBe("atlas");
    expect(projectSlugOf("/p/a%20b%2Fc/logs")).toBe("a b/c");
    expect(projectSlugOf(projectPath("ünï cødé", "logs"))).toBe("ünï cødé");
    // Malformed escapes come back raw instead of throwing.
    expect(projectSlugOf("/p/%E0%A4%A/logs")).toBe("%E0%A4%A");
    expect(projectSlugOf("/overview")).toBeUndefined();
    expect(projectSlugOf("/p/")).toBeUndefined();
    expect(projectSlugOf(null)).toBeUndefined();
  });
});

describe("the tables", () => {
  it("has the drawn workspace tabs and project views", () => {
    expect(WORKSPACE_TABS.map((t) => [t.label, t.href])).toEqual([
      ["Projects", "/overview"],
      ["Usage", "/usage"],
      ["Settings", "/workspace"],
    ]);
    expect(PROJECT_VIEWS.map((t) => [t.label, t.seg])).toEqual([
      ["Canvas", ""],
      ["Overview", "overview"],
      ["Deploys", "deploys"],
      ["Logs", "logs"],
      ["Metrics", "metrics"],
    ]);
  });

  it("lists Manifest, Security, Activity and Project settings under More, and not the legacy screens", () => {
    expect(PROJECT_MORE.map((e) => [e.label, e.seg])).toEqual([
      ["Manifest", "source"],
      ["Security", "security"],
      ["Activity", "activity"],
      ["Project settings", "settings"],
    ]);
    const more = PROJECT_MORE.map((e) => e.seg);
    for (const legacy of ["repository", "revisions", "observe"]) {
      expect(more).not.toContain(legacy);
      expect(PROJECT_VIEWS.map((e) => e.seg)).not.toContain(legacy);
      expect(PROJECT_LEGACY.map((e) => e.seg)).toContain(legacy);
    }
    // Navigator redirects to the Gimbal panel, so no table lists it any more.
    for (const list of [PROJECT_VIEWS, PROJECT_MORE, PROJECT_LEGACY]) expect(list.map((e) => e.seg)).not.toContain("navigator");
  });

  it("sends Activity to the workspace audit log filtered to the project, without an environment", () => {
    const activity = byId(PROJECT_MORE, "activity");
    expect(projectEntryHref(activity, "atlas", "staging")).toBe("/workspace/audit?project=atlas");
    expect(projectEntryHref(activity, "a b")).toBe("/workspace/audit?project=a%20b");
    expect(projectAuditHref("atlas")).toBe("/workspace/audit?project=atlas");
    expect(projectEntryHref(byId(PROJECT_MORE, "security"), "atlas", "staging")).toBe("/p/atlas/security?env=staging");
    expect(projectEntryHref(byId(PROJECT_MORE, "security"), "atlas")).toBe("/p/atlas/security");
  });

  it("covers the Settings groups and the avatar links", () => {
    expect(SETTINGS_NAV.map((g) => g.label)).toEqual(["Workspace", "Integrations", "Platform", "Gimbal"]);
    expect(SETTINGS_PAGES.map((p) => p.href)).toEqual(expect.arrayContaining([
      "/workspace/team", "/workspace/approvals", "/workspace/audit", "/workspace/cloud-accounts",
      "/integrations", "/platform/plugins", "/platform/source", "/platform", "/platform/environments",
      "/platform/readiness", "/platform/runbooks", "/platform/runners", "/platform/standing-grants",
      "/platform/placement", "/platform/settings", "/platform/releases", "/platform/connections",
      "/platform/coding-agent",
    ]));
    expect(AVATAR_MENU.map((e) => e.href)).toEqual(["/account", "/invite", "/apps", "/guide"]);
  });

  it("gives every entry a unique id within its table and across the chrome", () => {
    const tables: Record<string, readonly Destination[]> = {
      WORKSPACE_TABS, SETTINGS_PAGES, AVATAR_MENU, WORKSPACE_EXTRA, PROJECT_VIEWS, PROJECT_MORE, PROJECT_LEGACY,
    };
    for (const [name, list] of Object.entries(tables)) {
      const ids = list.map((e) => e.id);
      expect(new Set(ids).size, name).toBe(ids.length);
    }
    const workspace = [...WORKSPACE_TABS, ...SETTINGS_PAGES, ...AVATAR_MENU, ...WORKSPACE_EXTRA].map((e) => e.id);
    expect(new Set(workspace).size).toBe(workspace.length);
    const project = [...PROJECT_VIEWS, ...PROJECT_MORE, ...PROJECT_LEGACY].map((e) => e.id);
    expect(new Set(project).size).toBe(project.length);
    const all = [...workspace, ...project];
    expect(new Set(all).size).toBe(all.length);
    const groups = SETTINGS_NAV.map((g) => g.id);
    expect(new Set(groups).size).toBe(groups.length);
  });
});
