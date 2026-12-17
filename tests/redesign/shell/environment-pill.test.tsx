/**
 * The environment pill and the switcher it opens (24): the real environments
 * with their state word, where each runs and its running estimate; selecting
 * one goes through `setSelectedEnv`; "Create environment" opens the panel in
 * the current environment; and while a panel is open the pill is a plain label.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EnvironmentPill } from "@/components/shell/environment-pill";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nav = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/p/atlas/deploys",
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/components/shell/shell-context", () => ({
  useShell: () => ({
    boot: {
      connections: [
        { id: "c_aws", provider: "aws", region: "eu-west-1" },
        { id: "c_sbx", provider: "sandbox", region: "local" },
      ],
      providers: [],
    },
  }),
}));

const setSelectedEnv = vi.fn();
const project = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock("@/components/shell/project-context", () => ({
  useProjectData: () => project.data,
  useProjectDataOptional: () => project.data,
}));

const ENVIRONMENTS = [
  { id: "prod", name: "Production", class: "production", connectionId: "c_aws", deployedRevisionId: "r1", policies: { approvalRequired: true } },
  { id: "dev", name: "Development", class: "development", connectionId: "c_sbx", deployedRevisionId: "r2" },
  { id: "pr", name: "Preview", class: "development", connectionId: "c_aws" },
];
function setProject(selected = "prod") {
  project.data = {
    project: { id: "p1", slug: "atlas", name: "Atlas" },
    environments: ENVIRONMENTS,
    selectedEnvId: selected,
    selectedEnv: ENVIRONMENTS.find((e) => e.id === selected),
    setSelectedEnv,
    changesets: {
      prod: { items: [], cost: { currentMonthlyUsd: 65, deployedPerNodeMonthlyUsd: { api: 40, db: 25 } } },
      dev: { items: [], cost: { currentMonthlyUsd: 24, deployedPerNodeMonthlyUsd: { api: 24 } } },
    },
  };
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  nav.search = "?env=prod";
  setSelectedEnv.mockClear();
  setProject();
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const pill = () => host.querySelector<HTMLElement>('[data-tour="env-pill"]')!;
const switcher = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Environments"]')!;
const rows = () => Array.from(switcher().querySelectorAll<HTMLButtonElement>("li > button"));
async function open() {
  await act(async () => root.render(<EnvironmentPill />));
  await act(async () => (pill() as HTMLButtonElement).click());
  return switcher();
}

describe("the environment pill", () => {
  it("names the environment and says when production changes need approval", async () => {
    await act(async () => root.render(<EnvironmentPill />));
    expect(pill().tagName).toBe("BUTTON");
    expect(pill().getAttribute("aria-label")).toBe(
      "Environment: Production, production changes need approval. Switch environment"
    );
    expect(pill().querySelector('[aria-label="approval required"]')).not.toBeNull();
    expect(pill().querySelector("span.bg-ok")).not.toBeNull();
  });

  it("is orange and unlocked for a non-production environment", async () => {
    setProject("dev");
    await act(async () => root.render(<EnvironmentPill />));
    expect(pill().getAttribute("aria-label")).toBe("Environment: Development. Switch environment");
    expect(pill().querySelector("span.bg-signal")).not.toBeNull();
    expect(pill().querySelector('[aria-label="approval required"]')).toBeNull();
  });

  it("is a plain label, with no chevron or button, while a panel is open", async () => {
    nav.search = "?env=prod&panel=service&service=api";
    await act(async () => root.render(<EnvironmentPill />));
    expect(pill().tagName).toBe("SPAN");
    expect(pill().getAttribute("title")).toBe("Environment: Production");
    expect(host.querySelector("button")).toBeNull();
    expect(host.querySelector("svg.lucide-chevron-down")).toBeNull();
  });
});

describe("the environment switcher", () => {
  it("lists the real environments with their state word, hosting and estimate", async () => {
    const panel = await open();
    expect(panel).not.toBeNull();
    const text = rows().map((row) => row.textContent);
    expect(text[0]).toContain("Production");
    expect(text[0]).toContain("Live");
    expect(text[0]).toContain("AWS");
    expect(text[0]).toContain("2 services");
    expect(text[0]).toContain("est. $65/mo");
    expect(text[1]).toContain("Development");
    expect(text[1]).toContain("Running");
    expect(text[1]).toContain("1 service");
    expect(text[1]).toContain("Simulated");
    expect(text[1]).toContain("est. $24/mo");
    expect(text[2]).toContain("Preview");
    expect(text[2]).toContain("Not deployed");
    expect(text[2]).not.toContain("est.");
    // No expiry exists in the payload, so no "24h left".
    expect(panel.textContent).not.toMatch(/left/);
    expect(rows()[0].getAttribute("aria-current")).toBe("true");
    expect(rows()[1].getAttribute("aria-current")).toBeNull();
  });

  it("selects another environment through setSelectedEnv and closes", async () => {
    await open();
    await act(async () => rows()[1].click());
    expect(setSelectedEnv).toHaveBeenCalledWith("dev");
    expect(pill().getAttribute("aria-expanded")).toBe("false");
  });

  it("does not reselect the current environment", async () => {
    await open();
    await act(async () => rows()[0].click());
    expect(setSelectedEnv).not.toHaveBeenCalled();
    expect(pill().getAttribute("aria-expanded")).toBe("false");
  });

  it("creates an environment through the canvas panel, keeping the environment", async () => {
    const panel = await open();
    const create = Array.from(panel.querySelectorAll("a")).find((a) => a.textContent?.includes("Create environment"))!;
    expect(create.getAttribute("href")).toBe("/p/atlas?env=prod&panel=environment-create");
  });
});
