import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EnvironmentsSection } from "@/app/(product)/p/[slug]/settings/environments";
import type { Role } from "@/lib/actions/core";
import type { CloudConnection, Environment } from "@/lib/domain/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const capture = vi.hoisted(() => ({ confirm: vi.fn(), request: vi.fn() }));
vi.mock("@/app/(product)/p/[slug]/settings/access", () => ({ useGate: () => (role: Role) => role === "admin" ? undefined : "Admin required." }));
vi.mock("@/lib/client/api", () => ({ useJson: (uri: string | null) => { if (uri) capture.request(uri); return {}; } }));
vi.mock("@/components/screens/shared", async (original) => ({
  ...(await original<typeof import("@/components/screens/shared")>()),
  ActionConfirm: ({ actionId, input, scope, title }: { actionId: string; input: unknown; scope: unknown; title: string }) => {
    capture.confirm(actionId, input, scope);
    return <div role="dialog">{title}</div>;
  },
}));

const NOW = "2026-12-18T08:00:00.000Z";
const sandbox: CloudConnection = {
  id: "cs", workspaceId: "ws", provider: "sandbox", label: "Sandbox",
  region: "local", status: "healthy", grantedPermissions: [], createdAt: NOW,
};
const preview: Environment = {
  id: "e", projectId: "p", name: "preview", class: "sandbox", connectionId: "cs",
  region: "local", baseDomain: "env.example.test",
  policies: { approvalRequired: true, allowStatefulDeletion: false }, createdAt: NOW,
};
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});
const render = (env: Environment, role: Role = "admin") => act(async () => {
  root.render(<EnvironmentsSection environments={[env]} revisions={[]} deployments={[]} connections={[sandbox]}
    providerById={new Map()} connectionsLoaded role={role} projectId="p" refresh={() => {}} />);
});
const button = (label: string) => Array.from(host.querySelectorAll("button")).find(b => b.textContent?.trim() === label);

describe("environment settings lifetime", () => {
  it("defaults to persistent even if the name says preview and opens a metadata-only plan", async () => {
    await render(preview);
    expect(host.textContent).toContain("Persistent");
    expect(host.textContent).not.toContain("Expired");
    await act(async () => button("Schedule review")!.click());
    expect(capture.confirm).toHaveBeenCalledWith("env.setLifetime",
      { environmentId: "e", expectedReviewAt: null, reviewInHours: 24 }, { projectId: "p", environmentId: "e" });
    expect(capture.request).not.toHaveBeenCalled();
  });

  it("moves through the exact cutoff locally, then offers a separate plan for keeping it persistent", async () => {
    const deadline = new Date(Date.parse(NOW) + 500).toISOString();
    await render({ ...preview, previewReviewAt: deadline });
    await act(async () => vi.advanceTimersByTimeAsync(499));
    expect(host.textContent).toContain("Preview review scheduled");
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(host.textContent).toContain("Expired · review needed");
    expect(host.textContent).toContain("Nothing stops or deletes.");
    expect(capture.request).not.toHaveBeenCalled();
    expect(capture.confirm).not.toHaveBeenCalled();
    await act(async () => button("Keep persistent")!.click());
    expect(capture.confirm).toHaveBeenCalledWith("env.setLifetime",
      { environmentId: "e", expectedReviewAt: deadline, reviewInHours: null }, { projectId: "p", environmentId: "e" });
  });

  it("never exposes the preview editor in production, and gates it for viewers", async () => {
    await render({ ...preview, class: "production", previewReviewAt: NOW });
    expect(host.textContent).toContain("Persistent");
    expect(button("Schedule review")).toBeUndefined();
    expect(button("Keep persistent")).toBeUndefined();
    await render(preview, "viewer");
    expect(button("Schedule review")?.disabled).toBe(true);
  });
});

describe("AWS beta expiry", () => {
  const expiring: Environment = { ...preview, class: "staging", expiresAt: "2026-12-18T07:00:00.000Z" };
  it("says an expired environment takes no new deploys and lets an admin change the expiry", async () => {
    await render(expiring);
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(host.textContent).toContain("Expired 2026-12-18 07:00 UTC. New deploys are off.");
    expect(host.textContent).toContain("Nothing is deleted automatically");
    await act(async () => button("Change expiry")!.click());
    expect(capture.confirm).toHaveBeenCalledWith("env.setExpiry",
      { environmentId: "e", expectedExpiresAt: expiring.expiresAt, expiresInHours: 168 }, { projectId: "p", environmentId: "e" });
  });
  it("keeps the control off for an editor", async () => {
    await render(expiring, "editor");
    expect(button("Change expiry")!.disabled).toBe(true);
  });
});
