import { describe, expect, it } from "vitest";
import { githubAccessNotices, setupGithubModel, type GithubBindingSummary } from "@/lib/view/setup-github";

const binding = (overrides: Partial<GithubBindingSummary> = {}): GithubBindingSummary => ({
  bindingId: "web", owner: "example", repo: "web", repositoryId: 1, version: 1,
  state: "connected", ...overrides,
});
function model(...bindings: GithubBindingSummary[]) {
  return setupGithubModel({ role: "admin", authConfigured: true, binding: { status: "ready", appConfigured: true, bindings } });
}

describe("GitHub import: selected and unrelated repository access", () => {
  it("keeps an unrelated revocation out of an available source's warning", () => {
    const m = model(binding(), binding({ bindingId: "old", repo: "old", state: "revoked" }));
    expect(m.canChoose).toBe(true);
    const notices = githubAccessNotices(m.repositories, "web");
    expect(notices.selected).toBeUndefined();
    expect(notices.other).toEqual(["Access to example/old is no longer available."]);
    expect(m.revokedNote).toBe("Access to example/old is no longer available.");
    expect(m.repositories.find(r => r.bindingId === "old")?.disabled).toBe(true);
  });
  it("warns about the selected loss separately and preserves verified reasons", () => {
    const m = model(binding(), binding({ bindingId: "old", repo: "old", state: "revoked", revokedReason: "installation_suspended" }),
      binding({ bindingId: "removed", repo: "removed", state: "revoked", revokedReason: "repositories_removed" }));
    const notices = githubAccessNotices(m.repositories, "old");
    expect(notices.selected).toBe("Access to example/old is no longer available: the GitHub App installation is suspended.");
    expect(notices.other).toEqual(["Access to example/removed is no longer available: it was removed from the GitHub App installation."]);
  });
  it("does not assign blame or promise recovery for missing or unfamiliar reasons", () => {
    for (const reason of [undefined, "future_reason" as GithubBindingSummary["revokedReason"]]) {
      const m = model(binding({ state: "revoked", revokedReason: reason }));
      expect(m.canChoose).toBe(false);
      expect(m.revokedNote).toBe("Access to example/web is no longer available.");
      expect(githubAccessNotices(m.repositories, "web")).toEqual({ selected: m.revokedNote, other: [] });
    }
  });
});
