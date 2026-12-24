import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SourcePage from "@/app/(product)/p/[slug]/source/page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({ loaded: true, deployed: "rev-3" as string | undefined }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/p/atlas/source",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/screens/project-data", () => ({
  useSelectedEnv: () => ({
    data: state.loaded
      ? {
          project: { workingManifest: { version: 1, services: [], resources: [], bindings: [], routes: [] } },
          manifestHash: "h",
          revisions: [{ id: "rev-3", number: 3, message: "Add email" }],
        }
      : undefined,
    env: { id: "env-stg", name: "staging", deployedRevisionId: state.deployed },
    projectId: "p1",
    slug: "atlas",
    refresh: vi.fn(),
  }),
}));
vi.mock("@/components/shell/use-project-href", () => ({
  useProjectHref: () => (view = "") => `/p/atlas${view ? `/${view}` : ""}?env=env-stg`,
}));
// The editor has its own tests (editor-helpers); this file checks the chrome around it.
vi.mock("@/app/(product)/p/[slug]/source/working-tab", () => ({ WorkingTab: () => <p>working-tab</p> }));

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  state.loaded = true;
  state.deployed = "rev-3";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const render = () => act(async () => root.render(<SourcePage />));

describe("manifest source re-skin", () => {
  it("is titled Manifest, like the More menu entry, with a way back to the manifest screen", async () => {
    await render();
    expect(host.querySelector("h1")?.textContent).toBe("Manifest");
    expect(host.querySelector(".max-w-\\[1176px\\]")).not.toBeNull();
    const back = Array.from(host.querySelectorAll("a")).find((a) => a.textContent?.includes("Application manifest"));
    expect(back?.getAttribute("href")).toBe("/p/atlas/plan/manifest?env=env-stg");
    expect(host.textContent).toContain("Working copy saved");
    expect(host.textContent).toContain("r3 live in staging");
  });

  it("keeps the working copy, deployed snapshot and export tabs", async () => {
    await render();
    const tabs = Array.from(host.querySelectorAll('[role="tab"]')).map((t) => t.textContent);
    expect(tabs).toEqual(["Working copy", "Deployed (r3)", "Export"]);
    expect(host.textContent).toContain("working-tab");
  });

  it("says when the selected environment was never deployed", async () => {
    state.deployed = undefined;
    await render();
    expect(host.textContent).toContain("staging not deployed yet");
    expect(Array.from(host.querySelectorAll('[role="tab"]')).map((t) => t.textContent)).toContain("Deployed (none)");
  });

  it("loads inside the same layout", async () => {
    state.loaded = false;
    await render();
    expect(host.querySelector('[aria-busy="true"][aria-label="Loading the manifest"]')).not.toBeNull();
  });
});
