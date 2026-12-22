import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { EnvironmentCard } from "@/app/(product)/p/[slug]/settings/environments/environment-card";
import type { Environment } from "@/lib/domain/types";

vi.mock("@/lib/client/environment-health", () => ({
  useEnvironmentHealth: () => ({ data: undefined, loading: false }),
}));
vi.mock("@/app/(product)/p/[slug]/settings/access", () => ({
  useGate: () => () => undefined,
}));

function mounted(policies: Environment["policies"]) {
  const env: Environment = {
    id: "prod-fixture", name: "Production", projectId: "project-fixture", class: "production",
    region: "us-east-1", connectionId: "unknown-connection", baseDomain: "unit.example.test",
    createdAt: "2026-12-01T00:00:00Z", policies,
  };
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(
    <EnvironmentCard env={env} connection={undefined} connections={[]} providerById={new Map()}
      connectionsLoaded revision={undefined} deployment={undefined} onlyOne role="admin" onPending={() => {}} />,
  );
  const disclosure = [...el.querySelectorAll("details")].find((d) =>
    d.querySelector("summary")?.textContent?.includes("Budget & safeguards"))!;
  return { el, disclosure, summary: disclosure.querySelector("summary")! };
}

describe("environment guardrails say what the saved policies control", () => {
  it("labels a monthly threshold as a plan alert, not observed spend or a cap", () => {
    const { disclosure, summary } = mounted({
      budgetUsdMonthly: 25, approvalRequired: false, allowStatefulDeletion: false,
    });
    expect(disclosure.open).toBe(false);
    expect(summary.textContent).toContain("Plan alert at $25.00/mo");
    expect(summary.textContent).toContain("No extra environment approval");
    expect(summary.textContent).not.toMatch(/forecast|estimate|No approval required/);
    summary.click();
    expect(disclosure.open).toBe(true);
    expect(disclosure.textContent).toMatch(/plan estimate exceeds this amount/i);
    expect(disclosure.textContent).toMatch(/not a spending cap/i);
    expect(disclosure.textContent).toMatch(/other release checks still apply/i);
    expect(disclosure.querySelector("input")?.value).toBe("25");
  });

  it("keeps an enabled irreversible-data warning visible, even with extra approval on", () => {
    const { el, disclosure, summary } = mounted({ approvalRequired: true, allowStatefulDeletion: true });
    expect(disclosure.open).toBe(false);
    expect(summary.textContent).toContain("No plan spend alert");
    expect(summary.textContent).toContain("Environment approval on");
    expect(summary.textContent).not.toMatch(/\$0|no spending/i);
    const outside = [...el.querySelectorAll("p")].find((p) =>
      p.textContent?.includes("Rollback does not restore data."))!;
    expect(outside).toBeDefined();
    expect(outside.closest("details")).toBeNull();
    expect(disclosure.textContent).toContain("A person must approve deployments to this environment.");
  });
});
