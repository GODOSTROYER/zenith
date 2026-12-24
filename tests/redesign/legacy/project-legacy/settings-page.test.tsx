import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "@/app/(product)/p/[slug]/settings/page";
import { gate } from "@/app/(product)/p/[slug]/settings/access";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({ role: "admin" as string, loaded: true }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/p/atlas/settings",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/screens/project-data", () => ({
  useSelectedEnv: () => ({
    data: state.loaded
      ? { project: { id: "p1", name: "Atlas", workingManifest: { services: [], resources: [], bindings: [], routes: [] } }, environments: [], revisions: [] }
      : undefined,
    env: { id: "env-stg", name: "staging" },
    projectId: "p1",
    slug: "atlas",
    refresh: vi.fn(),
  }),
}));
vi.mock("@/components/shell/shell-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/shell/shell-context")>()),
  useShell: () => ({
    boot: { role: state.role, workspace: { id: "w1", name: "Kepler Labs", slug: "kepler-labs" }, connections: [], providers: [], deployments: [] },
    catalog: [],
    refresh: vi.fn(),
  }),
  useShellOptional: () => undefined,
}));
vi.mock("@/components/shell/use-project-href", () => ({
  useProjectHref: () => (view = "", params: Record<string, string | undefined> = {}) => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
    return `/p/atlas${view ? `/${view}` : ""}${q ? `?${q}` : ""}`;
  },
}));
// The sections own their behaviour and tests; this file checks the page around them.
vi.mock("@/app/(product)/p/[slug]/settings/environments", () => ({ EnvironmentsSection: () => <p>environments-section</p> }));
vi.mock("@/app/(product)/p/[slug]/settings/connections", () => ({ ConnectionsSection: () => <p>connections-section</p> }));
vi.mock("@/app/(product)/p/[slug]/settings/secrets", () => ({ SecretsSection: () => <p>secrets-section</p> }));
vi.mock("@/app/(product)/p/[slug]/settings/settings-alerts", () => ({ AlertChannelsSection: () => <p>alerts-section</p> }));

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  state.role = "admin";
  state.loaded = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const render = () => act(async () => root.render(<SettingsPage />));
const linkTo = (href: string) => Array.from(host.querySelectorAll("a")).find((a) => a.getAttribute("href") === href);

describe("project settings re-skin", () => {
  it("uses the project page header and view width", async () => {
    await render();
    expect(host.querySelector("h1")?.textContent).toBe("Project settings");
    expect(host.querySelector(".max-w-\\[1176px\\]")).not.toBeNull();
    expect(host.textContent).toContain("Kepler Labs");
    expect(linkTo("/workspace")?.textContent).toContain("Workspace settings");
  });

  it("replaces the duplicated workspace sections with rows that link to their new home, keeping the old anchors", async () => {
    await render();
    expect(host.textContent).not.toContain("Preview and rename");
    expect(host.textContent).not.toContain("Managed hosting tier");
    for (const [id, href, where] of [
      ["workspace-name", "/workspace/general", "General"],
      ["members", "/workspace/team", "Team & access"],
      ["billing", "/usage/billing", "Usage → Billing"],
    ]) {
      const row = host.querySelector(`#${id}`);
      expect(row, id).not.toBeNull();
      expect(row!.querySelector("a")?.getAttribute("href")).toBe(href);
      expect(row!.textContent).toContain(`Managed in workspace settings → ${where}`);
    }
    expect(host.querySelector("#workspace")).not.toBeNull();
  });

  it("keeps environments, connections and secrets controls and links each to its canvas home", async () => {
    await render();
    for (const text of ["environments-section", "connections-section", "secrets-section", "alerts-section"]) expect(host.textContent).toContain(text);
    expect(linkTo("/p/atlas?panel=environment-create")).toBeDefined();
    expect(linkTo("/p/atlas/cloud-accounts")).toBeDefined();
    expect(linkTo("/p/atlas")?.textContent).toContain("Open the canvas");
    expect(linkTo("/p/atlas/overview/alerts")).toBeDefined();
    expect(linkTo("/p/atlas/source")?.textContent).toContain("Open manifest");
    expect(host.textContent).not.toMatch(/Observe|Infrastructure/);
  });

  it("navigates sections with the settings-style sub-navigation", async () => {
    await render();
    const nav = host.querySelector('nav[aria-label="Settings sections"]')!;
    const items = Array.from(nav.querySelectorAll("a")).map((a) => a.textContent);
    expect(items).toEqual(["Workspace", "Environments", "Connections", "Secrets", "Alerts", "Export", "Danger zone"]);
    const current = nav.querySelector('[aria-current="location"]')!;
    expect(current.className).toContain("bg-signal-dim");
    expect(current.className).toContain("text-signal-text");
  });

  it("gates project deletion for non-admins and points them at Team & access", async () => {
    state.role = "viewer";
    await render();
    const del = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes("Delete project"));
    expect(del?.disabled).toBe(true);
    expect(gate("viewer", "project.delete")).toContain("Settings → Team & access");
    expect(gate("viewer", "project.delete")).not.toContain("on this page");
  });

  it("shows a loading skeleton inside the same layout before the payload arrives", async () => {
    state.loaded = false;
    await render();
    expect(host.querySelector('[aria-busy="true"][aria-label="Loading project settings"]')).not.toBeNull();
    expect(host.querySelector(".max-w-\\[1176px\\]")).not.toBeNull();
  });
});
