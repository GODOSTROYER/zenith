import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, type AnchorHTMLAttributes } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ShareProjectBody } from "@/components/workspace/share-project-body";
import { TeamDeployAccess } from "@/components/workspace/team-deploy-access";

const state = vi.hoisted(() => ({ invite: vi.fn(), copy: vi.fn() }));
vi.mock("next/link", () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} /> }));
vi.mock("@/lib/client/team-access-sharing", async (original) => ({
  ...await original<typeof import("@/lib/client/team-access-sharing")>(), invite: state.invite, copyText: state.copy,
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("workspace-only access surfaces", () => {
  let root: Root;
  let host: HTMLDivElement;
  const button = (caption: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === caption);

  beforeEach(() => {
    state.invite.mockReset();
    state.copy.mockReset();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  it("offers a URL for existing members, not project sharing or bulk invitations", async () => {
    state.copy.mockResolvedValue(true);
    act(() => root.render(<ShareProjectBody project={{ id: "p1", name: "Atlas", slug: "atlas" }} onClose={() => {}} />));
    expect(host.textContent).toContain("Access is workspace-wide");
    expect(host.querySelector("a")?.getAttribute("href")).toBe("/workspace/team");
    expect(host.querySelector("form, input[type=email], input[type=checkbox]")).toBeNull();
    await act(async () => button("Copy link")?.click());
    expect(state.copy).toHaveBeenCalledExactlyOnceWith("http://localhost/p/atlas");
    expect(button("Copied")).toBeDefined();
    expect(state.invite).not.toHaveBeenCalled();
  });

  it("offers a read-only URL when clipboard access is unavailable", async () => {
    state.copy.mockResolvedValue(false);
    act(() => root.render(<ShareProjectBody project={{ id: "p1", name: "Atlas", slug: "atlas" }} onClose={() => {}} />));
    await act(async () => button("Copy link")?.click());
    const url = host.querySelector<HTMLInputElement>('input[aria-label="Project link"]');
    expect(url?.value).toBe("http://localhost/p/atlas");
    expect(url?.readOnly).toBe(true);
    expect(state.invite).not.toHaveBeenCalled();
  });

  it("renders policy-derived deployment access without per-person switches", () => {
    const environments = [
      { id: "stg", name: "Staging", projectId: "p1", class: "staging", policies: { approvalRequired: false } },
      { id: "prod", name: "Production", projectId: "p1", class: "production", policies: { approvalRequired: true } },
    ] as const;
    act(() => root.render(<TeamDeployAccess role="editor" environments={environments} />));
    expect([...host.querySelectorAll("dl > div")].map((row) => row.textContent)).toEqual([
      "StagingCan deploy", "ProductionNeeds approval",
    ]);
    expect(host.querySelector('button, input, [role="switch"]')).toBeNull();
    act(() => root.render(<TeamDeployAccess role="viewer" environments={environments} />));
    expect([...host.querySelectorAll("dd")].map((row) => row.textContent)).toEqual(["View only", "View only"]);
  });
});
