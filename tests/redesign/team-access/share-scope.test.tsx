import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, type AnchorHTMLAttributes } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ShareProjectBody } from "@/components/workspace/share-project-body";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const state = vi.hoisted(() => ({ invite: vi.fn(), preview: vi.fn() }));
vi.mock("next/link", () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}/> }));
vi.mock("@/components/shell/shell-context", () => ({
  useShell: () => ({ boot: { workspace: { id: "ws-a", name: "Acme" }, role: "admin", environments: [] } }),
}));
vi.mock("@/components/screens/use-stub", () => ({
  useStubRead: () => ({ data: [{name:"Example Person",email:"person@preview.example"}], loading: false }),
  useStubAction: () => ({ run: state.preview }),
}));
vi.mock("@/lib/client/team-access-sharing", async (original) => ({
  ...await original<typeof import("@/lib/client/team-access-sharing")>(), invite: state.invite,
}));

describe("project sharing scope", () => {
  let root: Root;
  let host: HTMLDivElement;
  const button = (caption:string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === caption)!;
  const add = (email:string) => {
    const input = host.querySelector<HTMLInputElement>('input[type=email]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, email);
      input.dispatchEvent(new Event("input", {bubbles:true}));
    });
    act(() => host.querySelector("form")!.dispatchEvent(new Event("submit", {bubbles:true,cancelable:true})));
  };
  const acceptScope = () => {
    const label = [...host.querySelectorAll("label")].find(l => l.textContent?.includes("every project in Acme"))!;
    act(() => (document.getElementById(label.htmlFor) as HTMLInputElement).click());
  };
  beforeEach(() => {
    state.invite.mockReset().mockResolvedValue({inviteUrl:"http://localhost/invite?invite=test"});
    state.preview.mockReset().mockResolvedValue(undefined);
    host = document.createElement("div"); document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<ShareProjectBody project={{id:"p1",name:"Atlas",slug:"atlas"}} onClose={() => {}}/>));
  });
  afterEach(() => {act(() => root.unmount());host.remove();});

  it("requires informed workspace access for the exact set of people and role", async () => {
    add("ada@test.invalid");
    expect(button("Create invitation links").disabled).toBe(true);
    acceptScope();
    expect(button("Create invitation links").disabled).toBe(false);
    act(() => button("Developer").click());
    expect(button("Create invitation links").disabled).toBe(true);
    acceptScope();
    add("sam@test.invalid");
    expect(button("Create invitation links").disabled).toBe(true);
    expect(state.invite).not.toHaveBeenCalled();
    acceptScope();
    await act(async () => button("Create invitation links").click());
    expect(state.invite.mock.calls).toEqual([["ws-a","ada@test.invalid","editor"],["ws-a","sam@test.invalid","editor"]]);
    expect(host.querySelector('[data-testid="share-copy-links"]')).not.toBeNull();
  });

  it("treats example contacts as a preview, never a workspace invitation", async () => {
    act(() => host.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
    await act(async () => button("Send invitation").click());
    expect(state.invite).not.toHaveBeenCalled();
    expect(state.preview).toHaveBeenCalledExactlyOnceWith({workspaceId:"ws-a",projectId:"p1",memberId:"person@preview.example",role:"viewer"});
  });
});
