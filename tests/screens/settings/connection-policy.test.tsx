import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { ConnectionsSection } from "@/app/(product)/p/[slug]/settings/connections";
import { MoveForm } from "@/app/(product)/p/[slug]/settings/environments/environment-forms";
import { providersOf, type ProviderInfo } from "@/app/(product)/p/[slug]/settings/shared";
import { cloudAccountRows } from "@/lib/view/setup-connections";
import type { Bootstrap } from "@/components/shell/shell-context";
import type { Environment, CloudConnection } from "@/lib/domain/types";

vi.mock("@/app/(product)/p/[slug]/settings/access", () => ({ useGate: () => () => undefined }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const provider = (id: ProviderInfo["id"]): ProviderInfo => ({ id, displayName: id, availability: "available", tagline: "", regions: [] });
const providers = [provider("aws"), provider("zenith"), provider("kubernetes")];
const props = { providers, providerById: new Map(providers.map(p => [p.id, p])), role: "admin" as const,
  projectId: "proj", connections: [], loaded: true, error: undefined, refresh: vi.fn() };
function mount() {
  const el = document.createElement("div"), root = createRoot(el);
  return { el, draw: (node: React.ReactNode) => act(() => root.render(node)), close: () => act(() => root.unmount()) };
}

describe("AWS beta settings manage accounts without legacy preview connections", () => {
  it("routes to the canonical picker, excluding the legacy create controls", () => {
    const m = mount();
    try {
      m.draw(<ConnectionsSection {...props} awsOnly />);
      expect(m.el.querySelector("a")?.getAttribute("href")).toBe("/workspace/cloud-accounts");
      expect(m.el.textContent).not.toMatch(/Connect a cloud|Use the managed platform|fall back/);
      m.draw(<ConnectionsSection {...props} awsOnly={false} />);
      expect(m.el.textContent).toContain("Connect a cloud");
    } finally { m.close(); }
  });
  it("gives a retry on a failed read and does not report no connections", () => {
    const m = mount(), retry = vi.fn();
    try {
      m.draw(<ConnectionsSection {...props} awsOnly error={new Error("Read failed")} reloadAccounts={retry} />);
      expect(m.el.textContent).toContain("Couldn’t load workspace cloud accounts");
      expect(m.el.textContent).not.toContain("Read failed");
      expect(m.el.textContent).not.toContain("No connection records");
      act(() => m.el.querySelector("button")!.click());
      expect(retry).toHaveBeenCalledOnce();
    } finally { m.close(); }
  });
  it("includes registered upcoming clouds in the picker with no connect action", () => {
    const betaProviders = providersOf({ providers, awsPrivateBeta: true } as unknown as Bootstrap);
    expect(betaProviders.find(p => p.id === "kubernetes")?.availability).toBe("planned");
    expect(cloudAccountRows({ providers: betaProviders, connections: [], role: "admin", awsOnly: true }).find(p => p.providerId === "kubernetes")?.action.kind).toBe("none");
    expect(providers[2].availability).toBe("available");
  });
  it("will not open a move confirmation for an already selected connection after revocation", () => {
    const m = mount(), submit = vi.fn();
    const connection: CloudConnection = { id: "next", workspaceId: "ws", label: "BYO", status: "healthy", provider: "aws", region: "us-east-1", grantedPermissions: [], createdAt: "2026-01-01T00:00:00Z" };
    const env = { id: "env", connectionId: "old" } as Environment;
    const draw = (c: CloudConnection) => m.draw(<MoveForm env={env} providerById={props.providerById} connections={[c]} onCancel={() => {}} onSubmit={submit} />);
    try {
      draw(connection);
      const select=m.el.querySelector("select")!;
      expect(select.value).toBe("");
      const previewBefore=[...m.el.querySelectorAll("button")].find(b=>b.textContent?.includes("Preview target change"))!;
      expect(previewBefore.disabled).toBe(true);
      act(()=>{select.value=connection.id;select.dispatchEvent(new Event("change",{bubbles:true}));});
      expect(previewBefore.disabled).toBe(false);
      draw({ ...connection, revokedAt: "2026-12-01T00:00:00Z" });
      const preview = [...m.el.querySelectorAll("button")].find(b => b.textContent?.includes("Preview target change"))!;
      expect(preview.disabled).toBe(true);
      act(() => preview.click());
      expect(submit).not.toHaveBeenCalled();
    } finally { m.close(); }
  });
});
