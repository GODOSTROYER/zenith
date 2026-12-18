/**
 * The product chrome around a page: the top bar for the route's mode, the
 * workspace switcher, the avatar menu and the Settings sub-navigation.
 *
 * What it guards (carried over from the old rail's tests): the page under the
 * chrome is never remounted and keeps its draft and focus while the chrome
 * re-renders or a menu opens and closes; menus close on Escape and return
 * focus; workspace sharing is reachable from each workspace's own row; and
 * switching workspace lands on Projects instead of a foreign project route.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useChromeSlots } from "@/components/shell/chrome-slot";
import { AppChrome } from "@/components/shell/app-chrome";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const push = vi.fn();
let pathname = "/p/atlas/source";
const { api } = vi.hoisted(() => ({ api: vi.fn(async () => ({})) }));
vi.mock("@/lib/client/api", () => ({ api, ApiError: class extends Error {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push, refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
const makeShell = () => ({
  catalog: [],
  refresh: vi.fn(),
  boot: {
    workspace: { id: "ws", name: "Kepler Labs" },
    workspaces: [{ id: "ws2", name: "Second workspace", role: "editor" }],
    projects: [{ id: "p1", name: "Atlas", slug: "atlas" }],
    members: [],
    auth: { configured: false },
    user: null,
    role: "editor",
  },
});
let shell = makeShell();
vi.mock("@/components/shell/shell-context", () => ({ useShell: () => shell, useShellOptional: () => shell }));
vi.mock("@/components/shell/command-palette", () => ({ CommandPalette: () => null }));

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  push.mockClear();
  api.mockClear();
  pathname = "/p/atlas/source";
  shell = makeShell();
  localStorage.clear();
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const render = (children: React.ReactNode = <div>Working surface</div>) =>
  act(async () => root.render(<AppChrome>{children}</AppChrome>));
const header = () => host.querySelector("header")!;
const escape = () =>
  act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
const avatar = () => host.querySelector<HTMLButtonElement>('[data-tour="avatar-menu"]')!;
const menuItems = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[role="menu"]:not([inert]) :is([role="menuitem"], [role="menuitemradio"])'));

function Selection({ slug, envId }: { slug: string; envId: string }) {
  const { registerHeaderEnvironment } = useChromeSlots();
  useEffect(() => registerHeaderEnvironment({ slug, envId }), [registerHeaderEnvironment, slug, envId]);
  return null;
}

let mounts = 0;
function WorkingSurface() {
  useEffect(() => {
    mounts += 1;
  }, []);
  return <input aria-label="Draft" defaultValue="unsaved resource" />;
}

describe("the top bar for the route", () => {
  it("shows the workspace name and the centre tabs on a workspace tab, with the current tab marked", async () => {
    pathname = "/usage";
    await render();
    expect(header().querySelector('[title="Workspace · Kepler Labs"]')).not.toBeNull();
    const tabs = header().querySelector('nav[data-tour="workspace-tabs"]')!;
    expect(Array.from(tabs.querySelectorAll("a")).map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Projects", "/overview"],
      ["Usage", "/usage"],
      ["Settings", "/workspace"],
    ]);
    expect(tabs.querySelector('[aria-current="page"]')?.textContent).toBe("Usage");
    // Usage shows the tabs as a second row on phones too.
    expect(host.querySelectorAll('nav[data-tour="workspace-tabs"]')).toHaveLength(2);
    expect(header().querySelector('[data-tour="ask-gimbal"]')).not.toBeNull();
    expect(header().querySelector('[data-tour="share"]')).toBeNull();
  });

  it("anchors the workspace tour on the visible phone Projects navigation as well as desktop", async () => {
    pathname = "/overview";
    await render();
    const phone = header().querySelector('nav[data-tour="workspace-tabs"] a[aria-label="Usage"]');
    expect(phone?.getAttribute("href")).toBe("/usage");
  });

  it("drops the tabs on a workspace sub-page", async () => {
    pathname = "/account";
    await render();
    expect(host.querySelector('nav[data-tour="workspace-tabs"]')).toBeNull();
    expect(header().querySelector('[title="Workspace · Kepler Labs"]')).not.toBeNull();
    expect(avatar()).not.toBeNull();
  });

  it("puts the Settings sub-navigation beside Settings pages, not beside the drawn document pages", async () => {
    pathname = "/platform/plugins";
    await render();
    const nav = host.querySelector('nav[aria-label="Settings"]')!;
    expect(nav).not.toBeNull();
    expect(nav.querySelector('a[aria-current="page"]')?.textContent).toBe("Plugins");
    expect(host.textContent).toContain("Working surface");

    pathname = "/workspace/team";
    await render();
    expect(host.querySelector('nav[aria-label="Settings"]')).toBeNull();
    expect(host.textContent).toContain("Working surface");
  });

  it("shows the project breadcrumb, Gimbal and the restricted project link at project level", async () => {
    await render();
    const crumb = header().querySelector('[data-tour="project-breadcrumb"]')!;
    expect(crumb.querySelector('a[href="/overview"]')).not.toBeNull();
    expect(crumb.textContent).toContain("Atlas");
    expect(header().querySelector('[data-tour="ask-gimbal"]')?.getAttribute("href")).toBe("/p/atlas?panel=gimbal");
    const projectLink = header().querySelector('button[data-tour="share"][aria-haspopup="dialog"]');
    expect(projectLink?.textContent).toBe("Project link");
    expect(header().querySelector('[title^="Workspace ·"]')).toBeNull();
    expect(host.querySelector('nav[data-tour="workspace-tabs"]')).toBeNull();
  });

  it("leaves the Gimbal action in the canvas dock instead of duplicating it in the project header", async () => {
    pathname = "/p/atlas";
    await render();
    expect(header().querySelector('[data-tour="ask-gimbal"]')).toBeNull();
    expect(header().querySelector('[data-tour="share"]')).not.toBeNull();
  });

  it("closes a focused project flow back to the canvas instead of showing the avatar", async () => {
    pathname = "/p/atlas/cloud-accounts";
    await render();
    expect(header().querySelector('a[aria-label="Close"]')?.getAttribute("href")).toBe("/p/atlas");
    expect(header().querySelector('[data-tour="avatar-menu"]')).toBeNull();
    expect(header().textContent).toContain("Atlas");
  });

  it("puts the actual environment in header Gimbal and Close links, never another project’s environment", async () => {
    pathname = "/p/atlas/source";
    await render(<Selection slug="atlas" envId="env_staging" />);
    expect(header().querySelector('[data-tour="ask-gimbal"]')?.getAttribute("href")).toBe("/p/atlas?env=env_staging&panel=gimbal");
    pathname = "/p/atlas/cloud-accounts";
    await render(<Selection slug="atlas" envId="env_other" />);
    expect(header().querySelector('a[aria-label="Close"]')?.getAttribute("href")).toBe("/p/atlas?env=env_other");
    pathname = "/p/other/cloud-accounts";
    await render(<Selection slug="atlas" envId="env_other" />);
    expect(header().querySelector('a[aria-label="Close"]')?.getAttribute("href")).toBe("/p/other");
  });

  it("names the workspace in a focused workspace flow", async () => {
    pathname = "/projects/new";
    await render();
    expect(header().textContent).toContain("Kepler Labs");
    expect(host.querySelector('nav[data-tour="workspace-tabs"]')).toBeNull();
    expect(avatar()).not.toBeNull();
  });
});

describe("the page under the chrome", () => {
  it("is not remounted, and keeps its draft and focus, when the route's chrome changes", async () => {
    mounts = 0;
    pathname = "/overview";
    await render(<WorkingSurface />);
    const draft = host.querySelector<HTMLInputElement>('input[aria-label="Draft"]')!;
    draft.focus();
    draft.value = "edited";
    pathname = "/usage";
    await render(<WorkingSurface />);
    pathname = "/workspace";
    await render(<WorkingSurface />);
    expect(host.querySelector('input[aria-label="Draft"]')).toBe(draft);
    expect(draft.value).toBe("edited");
    expect(document.activeElement).toBe(draft);
    expect(mounts).toBe(1);
  });

  it("is not remounted when a menu opens and closes, and the menu returns focus on Escape", async () => {
    mounts = 0;
    await render(<WorkingSurface />);
    const draft = host.querySelector<HTMLInputElement>('input[aria-label="Draft"]')!;
    const trigger = avatar();
    trigger.focus();
    await act(async () => trigger.click());
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const menu = document.querySelector('[role="menu"][aria-label^="Account menu"]');
    expect(menu).not.toBeNull();
    expect(menu?.contains(document.activeElement)).toBe(true);
    await escape();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
    expect(host.querySelector('input[aria-label="Draft"]')).toBe(draft);
    expect(draft.value).toBe("unsaved resource");
    expect(mounts).toBe(1);
  });
});

describe("the avatar menu", () => {
  it("shows the demo identity and every avatar destination", async () => {
    pathname = "/overview";
    await render();
    await act(async () => avatar().click());
    const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="Account menu, Demo user"]')!;
    expect(menu.textContent).toContain("Local demo — no sign-in");
    const links = Array.from(menu.querySelectorAll<HTMLAnchorElement>('a[role="menuitem"]')).map((a) => a.getAttribute("href"));
    expect(links).toEqual(["/account", "/invite", "/apps", "/guide"]);
    const labels = menuItems().map((item) => item.textContent ?? "");
    expect(labels.some((l) => l.startsWith("Recent activity"))).toBe(true);
    for (const theme of ["Light", "Dark", "AMOLED Dark", "System"]) {
      expect(labels.some((l) => l.startsWith(theme))).toBe(true);
    }
    // No user, no sign out.
    expect(labels.some((l) => l.includes("Sign out"))).toBe(false);
    // The workspace name is in the bar, so the menu does not repeat the workspaces.
    expect(menu.textContent).not.toContain("Second workspace");
  });

  it("offers sign out as a POST form for a signed-in user", async () => {
    pathname = "/overview";
    (shell.boot as Record<string, unknown>).user = { id: "u1", name: "Ada Lovelace", email: "ada@example.com" };
    (shell.boot.auth as { configured: boolean }).configured = true;
    await render();
    expect(avatar().getAttribute("aria-label")).toBe("Account menu: Ada Lovelace, Developer");
    await act(async () => avatar().click());
    const form = document.querySelector<HTMLFormElement>('[role="menu"] form')!;
    expect(form.getAttribute("action")).toBe("/auth/signout");
    expect(form.getAttribute("method")).toBe("post");
    expect(form.textContent).toContain("Sign out");
  });

  it("lists the other workspaces at project level and switching lands on Projects", async () => {
    await render();
    await act(async () => avatar().click());
    const other = menuItems().find((item) => item.textContent?.includes("Second workspace"))!;
    expect(other).toBeDefined();
    await act(async () => other.click());
    expect(api).toHaveBeenCalledWith("/api/workspace/select", { method: "POST", body: JSON.stringify({ workspaceId: "ws2" }) });
    expect(push).toHaveBeenCalledWith("/overview");
    expect(shell.refresh).toHaveBeenCalled();
  });
});

describe("the workspace switcher", () => {
  it("returns to Projects after switching workspace instead of retaining the current route", async () => {
    pathname = "/usage/billing";
    await render();
    const trigger = host.querySelector<HTMLButtonElement>('[title="Workspace · Kepler Labs"]')!;
    await act(async () => trigger.click());
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const destination = menuItems().find((item) => item.textContent?.includes("Second workspace"))!;
    await act(async () => destination.click());
    expect(api).toHaveBeenCalledWith("/api/workspace/select", { method: "POST", body: JSON.stringify({ workspaceId: "ws2" }) });
    expect(push).toHaveBeenCalledWith("/overview");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("does not switch when the current workspace is chosen", async () => {
    pathname = "/overview";
    await render();
    const trigger = host.querySelector<HTMLButtonElement>('[title="Workspace · Kepler Labs"]')!;
    await act(async () => trigger.click());
    const current = menuItems().find((item) => item.textContent?.startsWith("Kepler Labs"))!;
    await act(async () => current.click());
    expect(api).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it.each(["ws", "other workspace/&"])("opens sharing for workspace %s from its own row with no projects", async (workspaceId) => {
    pathname = "/overview";
    shell.boot.projects = [];
    shell.boot.workspaces = [
      { id: "ws", name: "Kepler Labs", role: "editor" },
      { id: "other workspace/&", name: "Second workspace", role: "viewer" },
    ];
    await render();
    const trigger = host.querySelector<HTMLButtonElement>('header button[aria-haspopup="menu"][title^="Workspace"]')!;
    await act(async () => trigger.click());
    const menu = document.querySelector('[role="menu"][aria-label="Workspace Kepler Labs"]')!;
    const shares = Array.from(menu.querySelectorAll<HTMLAnchorElement>('a[role="menuitem"][aria-label^="Share "]'));
    expect(shares.map((share) => [share.getAttribute("aria-label"), share.getAttribute("href")])).toEqual([
      ["Share Kepler Labs", "/workspace?workspace=ws"],
      ["Share Second workspace", "/workspace?workspace=other%20workspace%2F%26"],
    ]);
    for (const share of shares) expect(share.getAttribute("aria-disabled")).not.toBe("true");
    const share = shares.find((item) => item.getAttribute("href") === `/workspace?workspace=${encodeURIComponent(workspaceId)}`)!;
    // Observe the link's handler while preventing jsdom's unsupported navigation.
    share.addEventListener("click", (event) => event.preventDefault(), { once: true });
    await act(async () => share.click());
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(api).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(shell.refresh).not.toHaveBeenCalled();
  });

  it("disables creating a workspace in demo mode, with the reason", async () => {
    pathname = "/overview";
    await render();
    await act(async () => host.querySelector<HTMLButtonElement>('[title="Workspace · Kepler Labs"]')!.click());
    const create = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"][aria-disabled="true"]')).find((el) =>
      el.textContent?.includes("Create workspace")
    )!;
    expect(create).toBeDefined();
    expect(create.getAttribute("title")).toMatch(/demo mode/);
  });
});
