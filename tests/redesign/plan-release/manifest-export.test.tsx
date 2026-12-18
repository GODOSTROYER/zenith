import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { load } from "js-yaml";
import { ManifestScreen } from "@/app/(product)/p/[slug]/plan/manifest/manifest-screen";
import type { Manifest } from "@/lib/domain/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const state = vi.hoisted(() => ({
  query: "", manifest: undefined as Manifest | undefined,
  replace: vi.fn(), createObjectURL: vi.fn(), revokeObjectURL: vi.fn(), fetch: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/p/atlas/plan/manifest",
  useRouter: () => ({ replace: state.replace }),
  useSearchParams: () => new URLSearchParams(state.query),
}));
vi.mock("@/components/screens/project-data", () => ({
  useSelectedEnv: () => ({
    data: { project: { id: "p", workingManifest: state.manifest }, changesets: {} },
    env: { id: "sandbox", name: "Sandbox" },
  }),
}));
vi.mock("@/components/shell/shell-context", () => ({ useShell: () => ({ boot: { role: "editor", connections: [] } }) }));
vi.mock("@/components/shell/use-project-href", () => ({ useProjectHref: () => (view = "") => "/p/atlas/" + view }));

const DRAFT: Manifest = {
  version: 1,
  services: [{ id: "web", name: "draft-web", kind: "web", source: { type: "image", image: "repo/app:latest" },
    env: [{ key: "API_TOKEN", value: "inline-credential-canary" }, { key: "LOG_LEVEL", value: "debug" }],
    size: "small", replicas: 1, port: 3000, ownership: "managed" }],
  resources: [], routes: [], bindings: [],
};
let root: Root;
let host: HTMLDivElement;
let filename: string;
beforeEach(() => {
  vi.clearAllMocks();
  state.query = "view=yaml";
  state.manifest = structuredClone(DRAFT);
  state.createObjectURL.mockReturnValue("blob:zenith-test");
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = state.createObjectURL;
    static revokeObjectURL = state.revokeObjectURL;
  });
  vi.stubGlobal("fetch", state.fetch);
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    filename = this.download;
  });
  filename = "";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const render = () => act(async () => root.render(<ManifestScreen />));
const download = async () => {
  const button = Array.from(host.querySelectorAll("button")).find(b => b.textContent?.trim() === "Download YAML")!;
  await act(async () => button.click());
  const file = state.createObjectURL.mock.calls.at(-1)![0] as Blob;
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsText(file);
  });
  return text;
};

describe("authoritative Zenith draft and browser-only YAML export", () => {
  it("downloads the currently displayed stored draft, strips credential values, and performs no request", async () => {
    await render();
    expect(host.textContent).toContain("Source of truth: Zenith working draft");
    expect(host.textContent).toContain("Nothing is linked to or written to Git");
    expect(host.textContent).not.toContain("inline-credential-canary");
    expect(host.textContent).not.toContain("zenith.yaml");
    expect(host.querySelector('a[href="/p/atlas/source"]')?.textContent).toContain("Edit in Source");
    const yaml = await download();
    expect(filename).toBe("zenith-draft.yaml");
    expect(yaml).not.toContain("inline-credential-canary");
    expect(load(yaml)).toMatchObject({
      version: 1, services: [{ name: "draft-web", env: [{ key: "API_TOKEN" }, { key: "LOG_LEVEL", value: "debug" }] }],
    });
    expect(state.manifest).toEqual(DRAFT);
    expect(state.fetch).not.toHaveBeenCalled();
  });

  it("labels selected-node exports as partial and reads an updated draft without reading Git", async () => {
    state.query = "view=yaml&node=web&scope=node";
    state.manifest!.services[0].name = "updated-draft";
    await render();
    const yaml = await download();
    expect(filename).toBe("zenith-node.yaml");
    expect(load(yaml)).toMatchObject({ services: [{ name: "updated-draft" }] });
    expect(load(yaml)).not.toHaveProperty("version");
    expect(state.fetch).not.toHaveBeenCalled();
  });

  it("still exports an empty working draft", async () => {
    state.manifest!.services = [];
    await render();
    expect(load(await download())).toEqual(state.manifest);
  });
});
