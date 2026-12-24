/**
 * Recent activity, now reached from the avatar menu (it was the bell): an
 * unread dot and count on the avatar when a toast lands, the "Recent activity"
 * item opening the drawer, and one row per notification, each leading to the
 * trail of the project it is actually about.
 *
 * The regression the row tests guard is a row that opened the wrong project —
 * the panel used to put one URL, derived from the route or the workspace's
 * first project, on every row.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ActivityProvider } from "@/components/shell/activity";
import { AvatarMenu } from "@/components/shell/avatar-menu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const shell = vi.hoisted(() => ({ boot: undefined as unknown }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/p/atlas/deploys",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/lib/client/api", () => ({ api: vi.fn(), ApiError: class extends Error {} }));
vi.mock("@/components/shell/shell-context", () => ({
  useShell: () => ({ boot: shell.boot, loading: false, error: undefined, refresh: vi.fn(), catalog: [] }),
}));

const PROJECTS = [
  { id: "p1", name: "Atlas", slug: "atlas" },
  { id: "p2", name: "Borealis", slug: "borealis" },
];
const boot = (projects: unknown = PROJECTS) => ({
  workspace: { id: "ws", name: "Kepler Labs" },
  workspaces: [],
  projects,
  members: [],
  auth: { configured: false },
  user: null,
  role: "editor",
});

const STORE_KEY = "zenith-activity";

let root: Root;
let host: HTMLDivElement;

/** jsdom under recent Node can ship without Web Storage; the panel needs one. */
function fakeStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (k: string) => (values.has(k) ? values.get(k)! : null),
    key: (i: number) => [...values.keys()][i] ?? null,
    removeItem: (k: string) => void values.delete(k),
    setItem: (k: string, v: string) => void values.set(k, String(v)),
  } as Storage;
}

beforeEach(() => {
  shell.boot = boot();
  vi.stubGlobal("sessionStorage", fakeStorage());
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

/** Seed the per-tab buffer exactly as an earlier page load would have left it. */
const seed = (records: unknown[]) => sessionStorage.setItem(STORE_KEY, JSON.stringify(records));
const avatar = () => host.querySelector<HTMLButtonElement>('[data-tour="avatar-menu"]')!;
const render = () =>
  act(async () =>
    root.render(
      <ActivityProvider>
        <AvatarMenu />
      </ActivityProvider>
    )
  );
const recentItem = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')).find((el) =>
    el.textContent?.startsWith("Recent activity")
  )!;
const push = (toast: Record<string, unknown>) =>
  act(async () => {
    window.__zenithActivity?.({ ts: new Date().toISOString(), kind: "ok", ...toast } as never);
  });

async function openPanel() {
  await render();
  await act(async () => avatar().click());
  await act(async () => recentItem().click());
  return document.querySelector<HTMLElement>('[role="dialog"][aria-label="Recent activity"], [role="dialog"]')!;
}

const rows = (panel: HTMLElement) => [...panel.querySelectorAll("li")];

describe("unread activity on the avatar", () => {
  it("shows no dot until a notification arrives, then a dot and the count", async () => {
    await render();
    expect(avatar().querySelector("span.bg-signal")).toBeNull();
    expect(avatar().getAttribute("aria-label")).not.toMatch(/notification/);
    await push({ id: "a", title: "Atlas deployed", projectId: "p1" });
    await push({ id: "b", title: "Borealis deployed", projectId: "p2" });
    expect(avatar().querySelector("span.bg-signal")).not.toBeNull();
    expect(avatar().getAttribute("aria-label")).toMatch(/, 2 new notifications$/);
    await act(async () => avatar().click());
    expect(recentItem().textContent).toContain("2");
  });

  it("clears the unread state once the list is opened", async () => {
    await render();
    await push({ id: "a", title: "Atlas deployed", projectId: "p1" });
    expect(avatar().getAttribute("aria-label")).toMatch(/, 1 new notification$/);
    await act(async () => avatar().click());
    await act(async () => recentItem().click());
    expect(avatar().querySelector("span.bg-signal")).toBeNull();
    expect(avatar().getAttribute("aria-label")).not.toMatch(/notification/);
    const panel = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(rows(panel)).toHaveLength(1);
  });

  it("mirrors a live toast into the drawer with its project identity intact", async () => {
    await render();
    await push({ id: "live", title: "Borealis deployed", projectId: "p2" });
    await act(async () => avatar().click());
    await act(async () => recentItem().click());
    const panel = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(rows(panel)[0].textContent).toContain("Borealis deployed");
    expect(rows(panel)[0].querySelector("a")!.getAttribute("href")).toBe("/workspace/audit?project=borealis");
    // The live toast is also kept for the next page load.
    expect(JSON.parse(sessionStorage.getItem(STORE_KEY)!)[0].id).toBe("live");
  });
});

describe("the activity drawer's rows", () => {
  it("sends every row to its own project's trail", async () => {
    seed([
      { id: "a", title: "Atlas deployed", ts: "2026-09-01T10:00:00.000Z", kind: "ok", projectId: "p1" },
      { id: "b", title: "Borealis deployed", ts: "2026-09-01T10:01:00.000Z", kind: "ok", projectId: "p2" },
    ]);
    const panel = await openPanel();
    const hrefs = rows(panel).map((li) => li.querySelector("a")?.getAttribute("href"));
    expect(hrefs).toEqual(["/workspace/audit?project=atlas", "/workspace/audit?project=borealis"]);
  });

  it("does not route a row to the project in the current route", async () => {
    // The route is /p/atlas/…; this notification belongs to Borealis.
    seed([{ id: "b", title: "Borealis deployed", ts: "t", kind: "ok", projectId: "p2" }]);
    const panel = await openPanel();
    expect(rows(panel)[0].querySelector("a")!.getAttribute("href")).toBe("/workspace/audit?project=borealis");
  });

  it("says so, in plain text, when the row's project is gone or not yours", async () => {
    seed([{ id: "c", title: "Ghost deployed", ts: "t", kind: "ok", projectId: "deleted" }]);
    const panel = await openPanel();
    const row = rows(panel)[0];
    expect(row.querySelector("a")).toBeNull();
    expect(row.textContent).toMatch(/no longer available/i);
    expect(row.querySelector("span[title]")!.getAttribute("title")).toMatch(/no longer available/i);
  });

  it("never falls back to the first project for an unresolvable row", async () => {
    seed([{ id: "c", title: "Ghost", ts: "t", kind: "ok", projectSlug: "retired" }]);
    const panel = await openPanel();
    expect(panel.querySelectorAll('li a[href*="/workspace/audit"]')).toHaveLength(0);
  });

  it("loads records saved before notifications carried a project, as plain rows", async () => {
    seed([{ id: "old", title: "Something happened", ts: "t", kind: "info" }, "corrupt", { nonsense: true }]);
    const panel = await openPanel();
    expect(rows(panel)).toHaveLength(1);
    expect(rows(panel)[0].textContent).toContain("Something happened");
    expect(rows(panel)[0].querySelector("a")).toBeNull();
    // A record that never had a project is not an error state.
    expect(rows(panel)[0].textContent).not.toMatch(/no longer available/i);
  });

  it("survives a corrupt buffer without losing the drawer", async () => {
    sessionStorage.setItem(STORE_KEY, "{not json");
    const panel = await openPanel();
    expect(panel.textContent).toContain("Nothing yet");
  });

  it("holds off on the unavailable verdict until the project list has loaded", async () => {
    shell.boot = { ...boot(), projects: undefined };
    seed([{ id: "a", title: "Atlas deployed", ts: "t", kind: "ok", projectId: "p1" }]);
    const panel = await openPanel();
    expect(rows(panel)[0].textContent).not.toMatch(/no longer available/i);
    expect(rows(panel)[0].querySelector("a")).toBeNull();
    expect(panel.querySelector("footer")!.textContent).toContain("Loading this workspace");
  });

  it("names the project its footer link actually opens", async () => {
    const panel = await openPanel();
    const footer = panel.querySelector("footer")!;
    expect(footer.textContent).toContain("Atlas");
    expect(footer.querySelector("a")!.getAttribute("href")).toBe("/workspace/audit?project=atlas");
  });
});
