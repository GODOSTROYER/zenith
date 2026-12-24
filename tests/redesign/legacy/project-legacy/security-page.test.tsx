import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SecurityFinding } from "@/lib/domain/types";
import SecurityPage from "@/app/(product)/p/[slug]/security/page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({ role: "admin" as string, findings: [] as unknown[] }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/p/atlas/security",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/screens/project-data", () => ({
  useSelectedEnv: () => ({
    data: {
      findings: state.findings,
      environments: [{ id: "env-prod", name: "production", class: "production" }],
      revisions: [{ id: "rev-3", number: 3, message: "Add email" }],
    },
    env: { id: "env-stg", name: "staging" },
    projectId: "p1",
    slug: "atlas",
    refresh: vi.fn(),
  }),
}));
vi.mock("@/components/shell/shell-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/shell/shell-context")>()),
  useShell: () => ({ boot: { role: state.role }, catalog: [] }),
  useShellOptional: () => undefined,
}));
vi.mock("@/components/shell/use-project-href", () => ({
  useProjectHref: () => (view = "", params: Record<string, string | undefined> = {}) => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
    return `/p/atlas${view ? `/${view}` : ""}${q ? `?${q}` : ""}`;
  },
}));
vi.mock("@/app/(product)/p/[slug]/security/use-fix-plans", () => ({ useFixPlans: () => undefined }));

const finding = (over: Partial<SecurityFinding>): SecurityFinding => ({
  id: "f1",
  projectId: "p1",
  severity: "high",
  title: "Public bucket",
  detail: "Anyone can read it.",
  status: "open",
  createdAt: new Date().toISOString(),
  ...over,
});

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  state.role = "admin";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const render = () => act(async () => root.render(<SecurityPage />));

describe("security page re-skin", () => {
  it("renders the kit header and stat tiles inside the project view width", async () => {
    state.findings = [finding({})];
    await render();
    expect(host.querySelector("h1")?.textContent).toBe("Security");
    expect(host.querySelector(".max-w-\\[1176px\\]")).not.toBeNull();
    const summary = host.querySelector('[role="group"][aria-label="Security summary"]');
    expect(summary?.textContent).toContain("Open findings");
    expect(summary?.textContent).toContain("High severity");
  });

  it("shows severity as a sentence-case status chip, not the change-risk badge", async () => {
    state.findings = [finding({ severity: "high" }), finding({ id: "f2", severity: "low", title: "Low thing" })];
    await render();
    const chips = Array.from(host.querySelectorAll("li span[title$='severity.'], li span[title$='review first.']"));
    const labels = chips.map((c) => c.textContent);
    expect(labels).toContain("High");
    expect(labels).toContain("Low");
    const high = chips.find((c) => c.textContent === "High")!;
    expect(high.className).toContain("bg-err-dim");
    expect(high.className).not.toMatch(/signal/);
  });

  it("links the environment-policy finding to project settings and the canvas with the project href", async () => {
    state.findings = [
      finding({ id: "budget", title: "production has no monthly budget", environmentId: "env-prod", targetId: "svc-1", severity: "low",
        fix: { actionId: "env.setBudget", input: { environmentId: "env-prod", monthlyBudgetUsd: 95 }, label: "Set a $95/mo budget" } }),
    ];
    await render();
    const links = Array.from(host.querySelectorAll("a")).map((a) => [a.textContent, a.getAttribute("href")]);
    expect(links).toContainEqual(["Show on canvas", "/p/atlas?select=svc-1&env=env-prod"]);
    expect(links).toContainEqual(["Project settings → Environments", "/p/atlas/settings#environments"]);
  });

  it("points decision history at Deploys instead of the retired Revisions route", async () => {
    state.findings = [finding({ status: "resolved", fixedInRevisionId: "rev-3", resolvedAt: new Date().toISOString() } as Partial<SecurityFinding>)];
    await render();
    const landed = Array.from(host.querySelectorAll("a")).find((a) => a.textContent?.includes("landed in revision 3"));
    expect(landed?.getAttribute("href")).toBe("/p/atlas/deploys");
    expect(host.innerHTML).not.toContain("/revisions");
  });

  it("keeps the read-only state for viewers: callout, and fix / dismiss disabled", async () => {
    state.role = "viewer";
    state.findings = [finding({ fix: { actionId: "x", input: {}, label: "Fix it" } })];
    await render();
    expect(host.textContent).toContain("You have read-only access");
    const button = (name: string) => Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === name);
    expect(button("Review fix")?.disabled).toBe(true);
    expect(button("Dismiss")?.disabled).toBe(true);
    expect(button("Export JSON")?.disabled).toBe(false);
  });

  it("keeps the empty state with its export action", async () => {
    state.findings = [finding({ status: "dismissed", resolvedAt: new Date().toISOString() })];
    await render();
    expect(host.textContent).toContain("No open findings");
    expect(Array.from(host.querySelectorAll("button")).some((b) => b.textContent?.includes("Export findings (JSON)"))).toBe(true);
  });
});
