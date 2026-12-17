import { describe, expect, it } from "vitest";
import { resolveShell, settingsFrame, type ShellMode } from "@/components/shell/shell-routes";

const cases: [string, ShellMode][] = [
  /* workspace, with tabs */
  ["/overview", { level: "workspace", tabs: true }],
  ["/usage", { level: "workspace", tabs: true }],
  ["/workspace", { level: "workspace", tabs: true }],
  /* workspace sub-pages: no tabs, back link */
  ["/usage/billing", { level: "workspace", tabs: false, back: { href: "/usage", label: "Usage" } }],
  ["/usage/billing/atlas", { level: "workspace", tabs: false, back: { href: "/usage/billing", label: "Usage & billing" } }],
  /* Settings document pages (30, 43, 44) */
  ["/workspace/team", { level: "workspace", tabs: false, back: { href: "/workspace", label: "Settings" } }],
  ["/workspace/approvals", { level: "workspace", tabs: false, back: { href: "/workspace", label: "Settings" } }],
  ["/workspace/audit", { level: "workspace", tabs: false, back: { href: "/workspace", label: "Settings" } }],
  /* Settings pages beside the sub-navigation */
  ["/workspace/cloud-accounts", { level: "workspace", tabs: false }],
  ["/integrations", { level: "workspace", tabs: false }],
  ["/platform", { level: "workspace", tabs: false }],
  ["/platform/runbooks/x", { level: "workspace", tabs: false }],
  /* avatar destinations */
  ["/account", { level: "workspace", tabs: false }],
  ["/apps/x", { level: "workspace", tabs: false }],
  /* focused, workspace level */
  ["/projects/new", { level: "focused", back: { href: "/overview", label: "Projects" } }],
  ["/invite", { level: "focused" }],
  ["/agent/link", { level: "focused" }],
  ["/account/mfa/setup", { level: "focused", back: { href: "/account", label: "Account" } }],
  ["/apps/accept", { level: "focused" }],
  /* project, toolbar */
  ["/p/atlas", { level: "project", toolbar: true }],
  ["/p/atlas/overview", { level: "project", toolbar: true }],
  ["/p/atlas/deploys/dep_1", { level: "project", toolbar: true }],
  ["/p/atlas/logs", { level: "project", toolbar: true }],
  ["/p/atlas/security", { level: "project", toolbar: true }],
  /* project focused flows, no toolbar */
  ["/p/atlas/setup", { level: "project", toolbar: false }],
  ["/p/atlas/setup/review", { level: "project", toolbar: false }],
  ["/p/atlas/plan/manifest", { level: "project", toolbar: false }],
  ["/p/atlas/draft/readiness", { level: "project", toolbar: false }],
  /* 60–62: the focused scenario page owns Back / Exit and its step strip. */
  ["/p/atlas/simulate?subject=first-deploy&env=staging", { level: "focused" }],
  /* 34: ✕ back to the canvas */
  ["/p/atlas/cloud-accounts", { level: "focused", close: "/p/atlas" }],
];

describe("resolveShell", () => {
  it.each(cases)("%s", (path, mode) => {
    expect(resolveShell(path)).toEqual(mode);
  });

  it("ignores query strings, hashes and trailing slashes", () => {
    expect(resolveShell("/overview?q=atlas")).toEqual({ level: "workspace", tabs: true });
    expect(resolveShell("/overview/")).toEqual({ level: "workspace", tabs: true });
    expect(resolveShell("/p/atlas/?env=prod&panel=gimbal")).toEqual({ level: "project", toolbar: true });
    expect(resolveShell("/p/atlas/setup/?step=2#top")).toEqual({ level: "project", toolbar: false });
    expect(resolveShell("/workspace/team/?tab=invites")).toMatchObject({ back: { href: "/workspace" } });
    expect(resolveShell("/p/atlas/cloud-accounts?env=dev")).toEqual({ level: "focused", close: "/p/atlas" });
  });

  it("closes a project focused flow to its own project", () => {
    expect(resolveShell("/p/borealis/cloud-accounts/aws")).toEqual({ level: "focused", close: "/p/borealis" });
  });

  it("does not take a segment prefix for a whole segment", () => {
    expect(resolveShell("/p/atlas/setups")).toEqual({ level: "project", toolbar: true });
    expect(resolveShell("/workspace/teams")).toEqual({ level: "workspace", tabs: false });
    expect(resolveShell("/overviews")).toEqual({ level: "workspace", tabs: false });
  });

  it("gives an unknown route the workspace bar without tabs", () => {
    expect(resolveShell("/somewhere/else")).toEqual({ level: "workspace", tabs: false });
    expect(resolveShell("/")).toEqual({ level: "workspace", tabs: false });
    expect(resolveShell("")).toEqual({ level: "workspace", tabs: false });
  });
});

describe("settingsFrame", () => {
  it.each([
    ["/workspace/team", "document"],
    ["/workspace/approvals", "document"],
    ["/workspace/audit", "document"],
    ["/workspace/audit/2026", "document"],
    ["/workspace/cloud-accounts", "nav"],
    ["/integrations", "nav"],
    ["/platform", "nav"],
    ["/platform/runbooks/x", "nav"],
    ["/platform/runners?x=1", "nav"],
  ] as const)("%s is a %s Settings page", (path, frame) => {
    expect(settingsFrame(path)).toBe(frame);
  });

  it.each([
    "/workspace", "/overview", "/usage", "/usage/billing", "/usage/billing/atlas", "/account", "/apps/x",
    "/projects/new", "/invite", "/agent/link", "/account/mfa/setup", "/apps/accept",
    "/p/atlas", "/p/atlas/settings", "/p/atlas/setup", "/p/atlas/cloud-accounts", "/nowhere",
  ])("%s is not a Settings sub-page", (path) => {
    expect(settingsFrame(path)).toBeUndefined();
  });
});
