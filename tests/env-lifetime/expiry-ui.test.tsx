/** Expiry and teardown reviews where environments are listed. Pages render with loader fakes. */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, text } from "../screens/platform/render";
import type { PageContext } from "@/app/(product)/platform/_lib/loaders";
import EnvironmentsPage from "@/app/(product)/platform/environments/page";
import { EnvironmentExpiry } from "@/app/(product)/platform/environments/[id]/environment-expiry";
import { ExpiryControl } from "@/components/env-lifetime/expiry-control";
import { ExpiryLine } from "@/components/env-lifetime/expiry-line";
import type { Environment } from "@/lib/domain/types";
import { lifetimeSummary, roughDuration } from "@/lib/env-lifetime/view";

const state = vi.hoisted(() => ({ value: {} as unknown }));
vi.mock("@/app/(product)/platform/_lib/loaders", () => ({ loadEnvironments: async () => state.value }));

const NOW = Date.parse("2026-12-25T08:00:00.000Z"), HOUR = 3_600_000;
const at = (hours: number) => new Date(NOW + hours * HOUR).toISOString();
const list = async (role: PageContext["role"], reviewsUnreadable = false) => {
  state.value = {
    context: { workspaceId: "ws", principal: { kind: "user", id: "u", name: "U" }, role, environments: ["fresh", "soon", "gone", "sandbox"].map((id) => ({ id, name: id, class: "staging" })) },
    data: { reviewsUnreadable, environments: {
      fresh: { ...lifetimeSummary({ expiresAt: at(150) }, NOW), projectSlug: "p" },
      soon: { ...lifetimeSummary({ expiresAt: at(20) }, NOW), projectSlug: "p" },
      gone: { ...lifetimeSummary({ expiresAt: at(-50) }, NOW, at(-49)), projectSlug: "p" },
    } },
  };
  return mount(await EnvironmentsPage());
};
beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => vi.useRealTimers());

describe("words", () => {
  it.each([[0.5, "less than an hour"], [1, "1 hour"], [47.9, "47 hours"], [48, "2 days"], [167, "6 days"]])("%s hours is %s", (hours, words) => expect(roughDuration(hours * HOUR)).toBe(words));
  it("treats an unreadable date as expired and never invents one", () => {
    expect(lifetimeSummary({ expiresAt: "junk" }, NOW)).toMatchObject({ state: "expired", text: expect.stringContaining("could not be read") });
    expect(lifetimeSummary({ expiresAt: undefined }, NOW)).toMatchObject({ state: "none" });
  });
});

describe("the environments list", () => {
  it("puts expired environments first, with the open review and what to do", async () => {
    const el = await list("admin");
    const rows = [...el.querySelectorAll("li")].map((row) => row.textContent);
    expect(rows).toEqual([
      "goneStagingExpired 2 days ago. Teardown review is open.Tear it down, or extend it if you still need it.",
      "soonStagingExpires in 20 hours.Extend it if you still need it.",
      "freshStagingExpires in 6 days.",
      "sandboxStaging",
    ]);
    expect(text(el)).toContain("1 environment has expired");
    expect(text(el)).toContain("AWS keeps charging until it is torn down");
  });
  it("points people who cannot do it to an admin", async () => {
    expect(text(await list("editor"))).toContain("Ask an admin to tear it down or extend it.");
  });
  it("says when open reviews could not be read", async () => {
    expect(text(await list("admin", true))).toContain("Open teardown reviews could not be checked");
    expect(text(await list("admin"))).not.toContain("could not be checked");
  });
});

describe("one environment", () => {
  const notice = (hours: number, role: PageContext["role"]) => mount(<EnvironmentExpiry summary={lifetimeSummary({ expiresAt: at(hours) }, NOW, at(-1))} role={role} environmentId="e1" projectSlug="atlas" />);
  it("offers teardown and an extension to an admin", () => {
    const el = notice(-2, "admin");
    expect([...el.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Go to teardown", "#teardown"], ["Extend", "/p/atlas/settings?env=e1#environments"]]);
    expect(text(el)).toContain("Rollback and teardown still work");
    expect(text(el)).toContain("Teardown review opened 2026-12-25 07:00 UTC");
  });
  it("offers no extension to others, and nothing while there is time", () => {
    expect([...notice(-2, "editor").querySelectorAll("a")].map((a) => a.textContent)).toEqual(["Go to teardown"]);
    expect(text(notice(10, "admin"))).not.toContain("Go to teardown");
    expect(text(notice(100, "admin"))).toBe("");
  });
});

describe("the project's own controls", () => {
  const env = (hours: number) => ({ id: "e 1", expiresAt: at(hours) }) as Environment;
  const settled = (element: Parameters<typeof mount>[0]) => { const el = mount(element); act(() => { vi.advanceTimersByTime(1); }); return el; };
  it("links an expired environment to its teardown", () => {
    const el = settled(<ExpiryControl env={env(-1)} onChange={() => undefined} />);
    expect(el.querySelector("a")?.getAttribute("href")).toBe("/platform/environments/e%201#teardown");
  });
  it("shows expiry in the environment menu only when it is near or past", () => {
    expect(text(settled(<ExpiryLine env={env(-3)} />))).toBe("Expired 3 hours ago");
    expect(text(settled(<ExpiryLine env={env(5.5)} />))).toBe("Expires in 5 hours");
    expect(text(settled(<ExpiryLine env={env(100)} />))).toBe("");
  });
});
