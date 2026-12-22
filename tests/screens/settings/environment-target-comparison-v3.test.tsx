import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EnvironmentTargetComparison } from "@/app/(product)/p/[slug]/settings/environments/environment-target-comparison";

function mount(props: Parameters<typeof EnvironmentTargetComparison>[0]) {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(<EnvironmentTargetComparison {...props} />);
  return { root, row: (label: string) => [...root.querySelectorAll("dt")].find(x => x.textContent === label)?.nextElementSibling?.textContent };
}

describe("future deployment target comparison", () => {
  it("keeps the saved assignment when the alternate changes eligibility", () => {
    const current = { label: "Team AWS", region: "ap-south-1" }, proposed = { label: "Europe AWS", region: "eu-west-1" };
    const before = mount({ current, proposed, state: "eligible" }), after = mount({ current, proposed, state: "unavailable" });
    expect(after.row("Current target")).toEqual(before.row("Current target"));
    expect(after.row("Current target")).toContain("Team AWS");
    expect(after.row("Current target")).not.toContain("Europe AWS");
    expect(after.row("Proposed target")).toMatch(/Europe AWS.*unavailable.*eu-west-1/);
    expect(after.root.textContent).not.toMatch(/deployed|serving|migrated/i);
  });
  it("does not show stale identity in a blank proposal or invent the previous account", () => {
    const { root, row } = mount({ state: "none", proposed: { label: "Stale AWS" } });
    expect(row("Current target")).toBe("Not confirmed");
    expect(row("Proposed target")).toBe("Not selected");
    expect(root.textContent).not.toContain("Stale AWS");
  });
});
