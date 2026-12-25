/** Platform pages under the Settings navigation: one navigation, the kit header, back links, kept notices. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mount, text } from "../../../screens/platform/render";
import type { PageContext } from "@/app/(product)/platform/_lib/loaders";
import PlatformLayout from "@/app/(product)/platform/layout";
import ConnectionsPage from "@/app/(product)/platform/connections/page";
import AwsPage from "@/app/(product)/platform/connections/aws/page";
import EnvironmentsPage from "@/app/(product)/platform/environments/page";
import EnvironmentPage from "@/app/(product)/platform/environments/[id]/page";
import InvestigationsPage from "@/app/(product)/platform/environments/[id]/incidents/page";
import OperationPage from "@/app/(product)/platform/operations/[id]/page";
import DeploymentPage from "@/app/(product)/platform/deployments/[id]/page";
import ErrorPage from "@/app/(product)/platform/error";
import { PlatformPage } from "@/app/(product)/platform/_components/platform-page";
import { SETTINGS_PAGES } from "@/components/shell/destinations";

const state = vi.hoisted(() => ({ value: {} as unknown }));
vi.mock("@/app/(product)/platform/_lib/loaders", () => ({
  loadPage: async () => state.value, loadEnvironments: async () => state.value, loadOperations: async () => state.value,
  loadOperation: async () => state.value, loadEnvironment: async () => state.value,
  loadInvestigations: async () => state.value, loadPolicy: async () => state.value,
  loadDeployment: async () => state.value,
  one: (params: Record<string, unknown>, key: string) => typeof params[key] === "string" ? params[key] : undefined,
  OPERATION_STATUSES: ["running"],
}));
vi.mock("@/lib/connections/service", () => ({ listConnections: async () => [] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/platform" }));

const context = (environments: PageContext["environments"] = []): PageContext => ({ workspaceId: "ws_1", principal: { kind: "user", id: "human", name: "Human" }, role: "viewer", environments });
const params = Promise.resolve({ id: "env_1" });
const backLink = (el: HTMLElement) => el.querySelector("header a");
beforeEach(() => { state.value = { error: "Platform store unavailable." }; });

describe("platform frame", () => {
  it("the layout sets the document column and renders no second navigation", () => {
    const el = mount(PlatformLayout({ children: <p>body</p> }));
    expect(el.querySelector(".max-w-\\[1072px\\]")).not.toBeNull();
    expect(el.querySelector("nav")).toBeNull();
    expect(readFileSync(path.resolve("src/app/(product)/platform/layout.tsx"), "utf8")).not.toContain("PlatformNav");
  });

  it("every page keeps the authenticator notice and its link, and the evidence notice where asked", () => {
    const el = mount(<PlatformPage title="Releases" meta="Meta line" evidence><p>body</p></PlatformPage>);
    expect(el.querySelector("h1")?.textContent).toBe("Releases");
    expect(text(el)).toContain("Privileged actions require authenticator verification.");
    expect(el.querySelector('a[href="/account/mfa/challenge"]')?.textContent).toBe("Verify your authenticator");
    expect(text(el)).toContain("Evidence: contract");
    expect(text(el)).toContain("have not been verified against a live cloud");
    expect(text(mount(<PlatformPage title="Plugins" />))).not.toContain("Evidence: contract");
  });

  it("the error boundary keeps a heading and its retry", () => {
    const reset = vi.fn();
    const el = mount(<ErrorPage reset={reset} />);
    expect(el.querySelector("h1")).not.toBeNull();
    [...el.querySelectorAll("button")].find((b) => b.textContent === "Retry")!.click();
    expect(reset).toHaveBeenCalledOnce();
  });
});

describe("navigation reachability", () => {
  it("Connect AWS, which has no Settings entry, is a header action on Cloud connections", async () => {
    expect(SETTINGS_PAGES.some((p) => p.href === "/platform/connections/aws")).toBe(false);
    state.value = { context: context(), data: [] };
    const el = mount(await ConnectionsPage());
    expect(el.querySelector('header a[href="/platform/connections/aws"]')?.textContent).toContain("Connect AWS");
    state.value = { error: "Platform store unavailable." };
    expect(mount(await ConnectionsPage()).querySelector('header a[href="/platform/connections/aws"]')).not.toBeNull();
  });

  it.each([
    ["Connect AWS", () => AwsPage(), "/platform/connections"],
    ["environment", () => EnvironmentPage({ params, searchParams: Promise.resolve({}) }), "/platform/environments"],
    ["investigations", () => InvestigationsPage({ params }), "/platform/environments/env_1"],
    ["operation", () => OperationPage({ params }), "/platform"],
    ["deployment", () => DeploymentPage({ params }), "/platform"],
  ])("the %s page links back to its list even when loading fails", async (_name, render, href) => {
    const el = mount(await render());
    expect(backLink(el)?.getAttribute("href")).toBe(href);
    expect(text(el)).toContain("Platform store unavailable");
  });

  it("the environments list links each environment and names the next step when there are none", async () => {
    state.value = { context: context([{ id: "env_1", name: "staging", class: "staging" } as PageContext["environments"][number]]), data: null };
    const el = mount(await EnvironmentsPage());
    expect(el.querySelector('a[href="/platform/environments/env_1"]')?.textContent).toContain("staging");
    state.value = { context: context(), data: null };
    const empty = mount(await EnvironmentsPage());
    expect(text(empty)).toContain("No environments in this workspace yet");
    expect(empty.querySelector('a[href="/projects"]')).not.toBeNull();
  });
});
