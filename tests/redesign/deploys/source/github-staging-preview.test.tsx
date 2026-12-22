import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, type AnchorHTMLAttributes } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SourceView } from "@/app/(product)/p/[slug]/deploys/source/source-view";
import { DeliveryView } from "@/app/(product)/p/[slug]/deploys/source/[deliveryId]/delivery-view";
import { setupGithubModel } from "@/lib/view/setup-github";

const state = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("next/link", () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} /> }));
vi.mock("@/components/screens/project-data", () => ({
  useSelectedEnv: () => ({ projectId: "p-atlas", slug: "atlas", env: { id: "env-atlas" }, data: { project: { workspaceId: "ws-atlas" } } }),
}));
vi.mock("@/lib/client/api", async (original) => ({
  ...await original<typeof import("@/lib/client/api")>(), api: state.api,
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Source activity GitHub fixture", () => {
  let root: Root;
  let host: HTMLDivElement;
  const button = (caption: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === caption);
  const click = (caption: string) => {
    const el = button(caption);
    expect(el).toBeDefined();
    act(() => el!.click());
  };

  beforeEach(() => {
    state.api.mockReset().mockResolvedValue({ source: { repository: "real-project/binding", ref: "main" } });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  it("runs fixture authorization, staging switch and stale retry without an API call", () => {
    act(() => root.render(<SourceView fixtureEnabled />));
    expect(host.textContent).toContain("Local fixture only");
    expect(host.textContent).toContain("No fixture installation");
    expect(host.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("false");
    expect(button("Simulate push")).toBeUndefined();

    click("Simulate App authorization");
    expect(host.textContent).toContain("zenith-fixtures/staging-source");
    expect(host.textContent).toContain("pilot → Staging");
    const toggle = host.querySelector<HTMLElement>('[role="switch"]');
    act(() => toggle?.click());
    expect(toggle?.getAttribute("aria-checked")).toBe("true");

    click("Simulate recorder failure");
    expect(host.textContent).toContain("Attempt log for fixture-1");
    expect(button("Retry fixture delivery")).toBeDefined();
    click("Advance fixture branch");
    click("Retry fixture delivery");
    expect(host.textContent).toContain("this commit is no longer the selected branch head");
    expect(host.querySelectorAll('div[aria-label="Fixture delivery details"] li')).toHaveLength(2);
    expect(button("Retry fixture delivery")).toBeUndefined();
    expect(state.api).not.toHaveBeenCalled();
  });

  it("shows the real binding and no delivery history or fixture controls in ordinary mode", async () => {
    await act(async () => root.render(<SourceView />));
    expect(state.api).toHaveBeenCalledExactlyOnceWith(
      "/api/platform/v1/github/project-source?projectId=p-atlas",
      expect.objectContaining({ headers: { "x-zenith-workspace": "ws-atlas" }, credentials: "same-origin" }),
    );
    expect(host.textContent).toContain("real-project/binding");
    expect(host.textContent).toContain("Push history is unavailable");
    expect(host.querySelector('[role="switch"]')).toBeNull();
    expect(button("Simulate App authorization")).toBeUndefined();
  });

  it("shows a retry, not a new connection prompt, when an existing source cannot be read", async () => {
    state.api.mockRejectedValueOnce(new Error("internal upstream error"));
    await act(async () => root.render(<SourceView />));
    expect(host.textContent).toContain("Repository could not be loaded");
    expect(host.textContent).not.toContain("No repository connected");
    expect(host.textContent).not.toContain("internal upstream error");
    expect(host.querySelector('a[href*="/setup/github"]')).toBeNull();

    await act(async () => button("Retry")?.click());
    expect(state.api).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain("real-project/binding");
  });

  it("does not interpret a malformed response as a disconnected repository", async () => {
    state.api.mockResolvedValueOnce({});
    await act(async () => root.render(<SourceView />));
    expect(host.textContent).toContain("Repository could not be loaded");
    expect(host.textContent).not.toContain("Connect a repository");
  });

  it("only offers connection when the server successfully confirms no source", async () => {
    state.api.mockResolvedValueOnce({ source: null });
    await act(async () => root.render(<SourceView />));
    expect(host.textContent).toContain("No repository connected");
    expect(host.querySelector('a[href*="/setup/github"]')?.textContent?.trim()).toBe("Connect a repository");
    expect(button("Retry")).toBeUndefined();
  });

  it("does not invent live data or a retry from an old delivery URL", () => {
    act(() => root.render(<DeliveryView />));
    expect(host.textContent).toContain("No live delivery to show");
    expect(button("Retry delivery")).toBeUndefined();
    expect(state.api).not.toHaveBeenCalled();
  });

  it("does not imply fake installations or a working push authorization", () => {
    const model = setupGithubModel({ role: "admin", authConfigured: true, binding: {
      status: "ready", bindings: [], appConfigured: true,
    } });
    expect(model).toMatchObject({ state: "no-repositories", account: null, repositories: [] });
    expect(model.permissions).toContainEqual(expect.objectContaining({
      title: "Receive installation changes", detail: expect.stringContaining("not connected"),
    }));
  });
});
