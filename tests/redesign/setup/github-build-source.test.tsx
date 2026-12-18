import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { GithubBuildSource } from "@/app/(product)/p/[slug]/repository/github-build-source";
import { Manifest } from "@/lib/domain/types";
import type { GithubBuildPreview } from "@/lib/view/github-build-draft";

const manifest = Manifest.parse({ version: 1, services: [{
  id: "web", name: "portfolio", kind: "web", source: { type: "git", repo: "https://github.com/fixture/web", ref: "1".repeat(40) },
}] });
const preview: GithubBuildPreview = {
  kind: "review", repository: "fixture/web", serviceId: "web", trackedRef: "production", appRoot: "",
  before: { ref: "1".repeat(40) }, pinned: { ref: "2".repeat(40), dockerfile: "Dockerfile", contextDir: "", contextDigest: "d".repeat(64) },
  draftDigest: "a".repeat(64), reviewDigest: "b".repeat(64),
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let finish: (() => void) | undefined;
function render() {
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const onStaged = vi.fn();
  act(() => root.render(<GithubBuildSource workspaceId="workspace" projectId="pweb" repository="fixture/web" manifest={manifest} onStaged={onStaged} />));
  finish = () => { act(() => root.unmount()); host.remove(); };
  return { host, onStaged };
}
const action = (host: HTMLElement, label: string) => [...host.querySelectorAll("button")].find(b => b.textContent === label);
const click = async (host: HTMLElement, label: string) => {
  const control = action(host, label);
  expect(control).toBeDefined();
  await act(async () => { control!.click(); });
};
afterEach(() => { finish?.(); finish = undefined; vi.unstubAllGlobals(); });

describe("GitHub build source draft review", () => {
  it("is inactive on mount, previews without a write, and sends only the reviewed digests when staged", async () => {
    const request = vi.fn().mockResolvedValueOnce(json(preview)).mockResolvedValueOnce(json({ status: "staged" }));
    vi.stubGlobal("fetch", request);
    const { host, onStaged } = render();
    expect(request).not.toHaveBeenCalled();
    expect(action(host, "Stage this commit")).toBeUndefined();
    await click(host, "Check tracked commit");
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toBe("/api/platform/v1/github/build-draft?projectId=pweb&serviceId=web");
    expect(host.textContent).toContain(preview.pinned.ref);
    expect(host.textContent).toContain(preview.pinned.contextDigest);
    await click(host, "Stage this commit");
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
      projectId: "pweb", serviceId: "web", draftDigest: preview.draftDigest, reviewDigest: preview.reviewDigest,
    });
    expect(request.mock.calls[1][1].method).toBe("POST");
    expect(onStaged).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("No build or deployment started");
  });

  it("shows a stale review honestly and does not re-check or attempt a new write until asked", async () => {
    const request = vi.fn().mockResolvedValueOnce(json(preview))
      .mockResolvedValueOnce(json({ error: { message: "This build review is out of date. Check the tracked commit again." } }, 409));
    vi.stubGlobal("fetch", request);
    const { host, onStaged } = render();
    await click(host, "Check tracked commit");
    await click(host, "Stage this commit");
    expect(host.textContent).toContain("This build review is out of date");
    expect(action(host, "Stage this commit")).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(2);
    expect(onStaged).not.toHaveBeenCalled();
  });
});
