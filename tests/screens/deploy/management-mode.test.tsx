/**
 * D3 UI: the three-way management-mode selector and the per-environment panel
 * on the Deploys page.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CloudConnection, Environment } from "@/lib/domain/types";

const confirms = vi.hoisted(() => ({ calls: [] as { actionId: string; input: unknown; scope: unknown }[] }));
vi.mock("@/components/screens/action-confirm", () => ({
  ActionConfirm: (props: { actionId: string; input: unknown; scope: unknown; onDone?: (r: unknown) => void; title: string }) => {
    confirms.calls.push({ actionId: props.actionId, input: props.input, scope: props.scope });
    return <div role="dialog" aria-label={props.title}><button onClick={() => props.onDone?.({ ok: true, summary: "done" })}>Confirm mode</button></div>;
  },
}));
vi.mock("@/components/deploy/manual-workspace-download", () => ({
  ManualWorkspaceDownload: ({ environmentName }: { environmentName: string }) => <button data-manual-download>Download OpenTofu workspace for {environmentName}</button>,
}));
vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => <a href={href} className={className}>{children}</a> }));

const { ManagementModeSelector, ManagementModeBadge } = await import("@/components/deploy/management-mode-selector");
const { ManagementModePanel } = await import("@/components/deploy/management-mode-panel");
const { MANAGEMENT_MODES } = await import("@/lib/domain/management-modes");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { confirms.calls = []; host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const radios = () => [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
const text = () => host.textContent ?? "";

const sandbox: CloudConnection = { id: "c-sb", workspaceId: "w", provider: "sandbox", label: "Sandbox", region: "local", status: "healthy", grantedPermissions: [], createdAt: "2026-11-01T00:00:00Z" };
const env = (managementMode?: Environment["managementMode"]): Environment => ({
  id: "env-1", projectId: "p1", name: "staging", class: "staging", connectionId: "c-sb", region: "local",
  policies: { approvalRequired: false, allowStatefulDeletion: false }, baseDomain: "staging.atlas.zenith.app", createdAt: "2026-11-01T00:00:00Z",
  ...(managementMode ? { managementMode } : {}),
});

describe("ManagementModeSelector", () => {
  it("renders the three modes as an accessible radio group with trade-offs and prerequisites", () => {
    act(() => root.render(<ManagementModeSelector value="zenith_managed" onSelect={() => {}} />));
    expect(host.querySelector('[role="radiogroup"]')?.getAttribute("aria-label")).toBe("How Zenith runs this environment");
    expect(radios().map((r) => r.dataset.mode)).toEqual(["manual", "zenith_managed", "fully_managed"]);
    expect(radios().map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    for (const mode of ["manual", "zenith_managed", "fully_managed"] as const) {
      const info = MANAGEMENT_MODES[mode];
      expect(text()).toContain(info.title);
      for (const p of info.prerequisites) expect(host.querySelector(`[data-prerequisites="${mode}"]`)?.textContent).toContain(p);
      for (const t of info.tradeoffs) expect(text()).toContain(t);
    }
    // roving tabindex: only the current mode is in the tab order
    expect(radios().map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
  });

  it("form mode reports the choice, including by arrow keys", () => {
    const onSelect = vi.fn();
    act(() => root.render(<ManagementModeSelector value={undefined} onSelect={onSelect} />));
    act(() => radios()[2].click());
    expect(onSelect).toHaveBeenLastCalledWith("fully_managed");
    act(() => { radios()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(onSelect).toHaveBeenLastCalledWith("zenith_managed");
    expect(confirms.calls).toHaveLength(0);
  });

  it("bound to an environment, choosing runs env.setManagementMode through the plan-first confirm", () => {
    const onChanged = vi.fn();
    act(() => root.render(<ManagementModeSelector value="manual" environment={{ id: "env-1", name: "staging" }} projectId="p1" onChanged={onChanged} />));
    act(() => radios()[0].click()); // the current mode: nothing to do
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    act(() => radios()[1].click());
    expect(confirms.calls.at(-1)).toEqual({ actionId: "env.setManagementMode", input: { environmentId: "env-1", mode: "zenith_managed" }, scope: { projectId: "p1", environmentId: "env-1" } });
    act(() => host.querySelector<HTMLButtonElement>('[role="dialog"] button')!.click());
    expect(onChanged).toHaveBeenCalledWith("zenith_managed");
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("a caller without the role sees why and cannot open the confirm", () => {
    act(() => root.render(<ManagementModeSelector value={undefined} environment={{ id: "env-1", name: "staging" }} disabledReason="This needs the editor role and you are viewer." />));
    act(() => radios()[1].click());
    expect(confirms.calls).toHaveLength(0);
    expect(text()).toContain("you are viewer");
  });

  it("badge names the mode or says it is not chosen", () => {
    act(() => root.render(<><ManagementModeBadge mode="manual" /><ManagementModeBadge mode={undefined} /></>));
    expect(text()).toContain("Mode: Manual");
    expect(text()).toContain("Mode not chosen");
  });
});

describe("ManagementModePanel", () => {
  const status = {
    aws: { visible: true as const, ready: false, checkedAt: "2026-12-09T00:00:00Z", failing: [
      { id: "temporal", label: "Temporal", detail: "Temporal at localhost:7233 is not usable: unavailable.", fix: "Start Temporal." },
      { id: "control_signing_key", label: "Control signing key (JWK)", detail: "No control-plane signing key is configured.", fix: "Set ZENITH_CONTROL_SIGNING_JWK." },
      { id: "oidc_signing_key", label: "OIDC signing key (JWK)", detail: "No OIDC signing key is configured.", fix: "Set ZENITH_OIDC_SIGNING_JWK." },
      { id: "oidc_issuer", label: "Public OIDC issuer", detail: "ZENITH_OIDC_ISSUER is not set.", fix: "Set ZENITH_OIDC_ISSUER." },
    ] },
    managed: { blockers: ["Demo mode has no signed-in person.", "Zenith-managed hosting is not configured (missing: ZENITH_MANAGED_CLUSTER_SERVER)."] },
  };

  it("manual mode: the workspace download is the deploy action, and Zenith only rehearses on the sandbox", () => {
    act(() => root.render(<ManagementModePanel env={env("manual")} slug="atlas" projectId="p1" connections={[sandbox]} status={status} />));
    expect(host.querySelector("[data-manual-download]")?.textContent).toContain("staging");
    const rehearse = [...host.querySelectorAll("a")].find((a) => a.textContent === "Rehearse in sandbox");
    expect(rehearse?.getAttribute("href")).toBe("/p/atlas?env=env-1");
    expect(text()).toContain("Mode: Manual");
    expect(host.querySelector("[data-readiness-gap]")).toBeNull();
  });

  it("zenith-managed: shows each failing execution-readiness check and routes to the AWS role connection", () => {
    act(() => root.render(<ManagementModePanel env={env("zenith_managed")} slug="atlas" projectId="p1" connections={[sandbox]} status={status} />));
    const gaps = [...host.querySelectorAll<HTMLElement>("[data-readiness-gap]")].map((li) => li.dataset.readinessGap);
    expect(gaps).toEqual(["temporal", "control_signing_key", "oidc_signing_key", "oidc_issuer"]);
    expect(text()).toContain("4 checks failing");
    expect(text()).toContain("No AWS connection yet.");
    expect([...host.querySelectorAll("a")].find((a) => a.textContent?.includes("Connect AWS roles"))?.getAttribute("href")).toBe("/platform/connections/aws");
    expect(host.querySelector("[data-manual-download]")).toBeNull();
  });

  it("zenith-managed for a viewer: readiness is not shown, and says so", () => {
    act(() => root.render(<ManagementModePanel env={env("zenith_managed")} slug="atlas" projectId="p1" connections={[sandbox]} status={{ ...status, aws: { visible: false } }} />));
    expect(host.querySelector("[data-readiness-gap]")).toBeNull();
    expect(text()).toContain("editors and admins only");
  });

  it("fully managed: shows what blocks enabling the managed platform before anyone clicks", () => {
    act(() => root.render(<ManagementModePanel env={env("fully_managed")} slug="atlas" projectId="p1" connections={[sandbox]} status={status} />));
    expect([...host.querySelectorAll("[data-managed-blocker]")].map((li) => li.textContent)).toEqual(status.managed.blockers);
    expect([...host.querySelectorAll("a")].find((a) => a.textContent?.includes("Use the managed platform"))?.getAttribute("href")).toBe("/p/atlas/settings#connections");
  });

  it("no mode yet: says where deploys go today and opens the chooser", () => {
    act(() => root.render(<ManagementModePanel env={env()} slug="atlas" projectId="p1" connections={[sandbox]} status={status} />));
    expect(text()).toContain("Mode not chosen");
    expect(text()).toContain("Deploys go through Sandbox (simulated, not billed)");
    expect(host.querySelector("details")?.open).toBe(true);
    expect(radios()).toHaveLength(3);
  });

  it("without server status it says so instead of guessing", () => {
    act(() => root.render(<ManagementModePanel env={env("zenith_managed")} slug="atlas" projectId="p1" connections={[sandbox]} />));
    expect(text()).toContain("could not be read");
  });
});
