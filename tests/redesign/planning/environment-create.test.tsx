import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateEnvironmentForm } from "@/components/panels/environment-create/create-form";
import type { CloudConnection } from "@/lib/domain/types";
import type { Bootstrap } from "@/components/shell/shell-context";
import type { ProjectData } from "@/components/shell/project-context";
import { environmentCopyHash } from "@/lib/view/env-recovery-create";
import { starterBoot, starterEnvironment, starterProject } from "../../screens/onboarding-fixtures";

const state = vi.hoisted(() => ({
  boot: undefined as Bootstrap | undefined,
  data: undefined as ProjectData | undefined,
  plan: vi.fn(),
  execute: vi.fn(),
  estimate: vi.fn(),
}));
vi.mock("@/components/shell/project-context", () => ({ useProjectDataOptional: () => state.data }));
vi.mock("@/components/shell/shell-context", async (original) => ({
  ...await original<typeof import("@/components/shell/shell-context")>(),
  useShellOptional: () => ({ boot: state.boot, catalog: [] }),
}));
vi.mock("@/components/ui/toast", () => ({ useToasts: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/client/planning-estimates", () => ({
  useEnvironmentEstimate: (...args: unknown[]) => state.estimate(...args),
}));

const azure: CloudConnection = {
  id: "old-azure", workspaceId: "w1", provider: "azure", label: "Legacy Azure", region: "eastus", status: "healthy",
  grantedPermissions: [], createdAt: "2026-01-01",
};
const aws: CloudConnection = { ...azure, id: "aws", provider: "aws", label: "Team AWS", region: "ap-south-1" };
const sandbox: CloudConnection = { ...azure, id: "sandbox", provider: "sandbox", label: "Sandbox", region: "local" };
const localstack: CloudConnection = { ...azure, id: "localstack", provider: "localstack", label: "LocalStack", region: "us-east-1" };
const formerManaged: CloudConnection = { ...azure, id: "old-managed", provider: "zenith", label: "Previous managed cluster" };
const production = (connection = azure) => ({
  ...starterEnvironment(), name: "prod", class: "production" as const, connectionId: connection.id, region: connection.region,
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const runner = { planAction: state.plan, executeAction: state.execute };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  const boot = starterBoot({ awsPrivateBeta: true, connections: [azure, aws, sandbox, localstack, formerManaged] });
  boot.providers = [
    ...boot.providers.map((p) => ({ ...p, availability: "available" as const })),
    { id: "zenith", displayName: "Zenith", availability: "available", tagline: "", regions: [] },
  ];
  state.boot = boot;
  state.data = {
    project: starterProject(), environments: [production()], selectedEnvId: "e1", selectedEnv: production(),
    deployReviewTokens: {}, manifestHash: "draft", revisions: [], findings: [], workingIssues: [], changesets: {},
    deployments: [], setSelectedEnv: vi.fn(), refresh: vi.fn(),
  };
  state.plan.mockResolvedValue({
    summary: "Creates an environment record only.", details: [], warnings: [], risk: "low",
    requiredRole: "editor", costDeltaUsd: 0, requiresApproval: false,
  });
  state.estimate.mockReturnValue({ data: undefined });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const draw = () => act(async () => root.render(<CreateEnvironmentForm close={vi.fn()} runner={runner} />));
const button = (name: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === name)!;
const hosting = () => host.querySelector<HTMLButtonElement>('button[role="combobox"][aria-label="Hosting"]')!;
const option = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')].find(el => el.textContent?.trim() === name)!;
const click = (el: HTMLElement) => act(async () => el.click());

describe("new environment hosting", () => {
  it("keeps previous cloud accounts visible but disabled, with one pill and no inherited target", async () => {
    await draw();
    expect(button("Copy Production").disabled).toBe(true);
    expect(button("Blank").getAttribute("aria-checked")).toBe("true");
    expect(hosting().textContent).toBe("Choose a connection");
    expect(button("Create environment").disabled).toBe(true);
    expect(host.textContent?.match(/Coming soon/g)).toHaveLength(1);
    expect(host.textContent).toContain("Live AWS deployment is paused");
    expect(state.estimate).toHaveBeenLastCalledWith("p1", "draft", undefined, undefined);

    await click(hosting());
    expect(option("Legacy Azure").getAttribute("aria-disabled")).toBe("true");
    expect(option("Previous managed cluster").getAttribute("aria-disabled")).toBe("true");
    expect(option("Team AWS").hasAttribute("aria-disabled")).toBe(false);
    expect(option("Sandbox (simulation)").hasAttribute("aria-disabled")).toBe(false);
    expect(option("LocalStack (local emulator)").hasAttribute("aria-disabled")).toBe(false);
    await click(option("Legacy Azure"));
    expect(hosting().textContent).toBe("Choose a connection");
    expect(state.plan).not.toHaveBeenCalled();

    await click(option("LocalStack (local emulator)"));
    await click(button("Create environment"));
    expect(state.plan).toHaveBeenCalledWith("env.create", {
      input: { class: "staging", name: "qa", connectionId: localstack.id, region: localstack.region },
      scope: { projectId: "p1", environmentId: "e1" },
    });
    expect(state.execute).not.toHaveBeenCalled();
  });

  it("does not promote an AWS preview or blocked historical account when no eligible choice exists", async () => {
    state.boot!.connections = [azure, aws];
    state.boot!.providers = state.boot!.providers.map(p => p.id === "aws" ? { ...p, availability: "preview" } : p);
    await draw();
    expect(button("Create environment").disabled).toBe(true);
    await click(hosting());
    expect(option("Team AWS — AWS is preview").getAttribute("aria-disabled")).toBe("true");
    await click(button("Create environment"));
    expect(state.plan).not.toHaveBeenCalled();
    expect(state.estimate).toHaveBeenLastCalledWith("p1", "draft", undefined, undefined);
  });

  it("can copy a compatible environment without implying a deployment", async () => {
    const original = production(aws);
    state.data!.environments = [original];
    await draw();
    expect(button("Copy Production").getAttribute("aria-checked")).toBe("true");
    expect(hosting().textContent).toBe("Team AWS");
    expect(host.textContent).toContain("Creating an environment does not deploy or copy data.");
    await click(button("Create environment"));
    expect(state.plan.mock.calls[0]?.[1].input).toEqual({ class: "staging", name: "qa",
      connectionId: aws.id, region: aws.region, lifetimeHours: 168,
      copySource: { environmentId: original.id, expectedSettingsHash: environmentCopyHash(original) } });
  });

  it("preserves ordinary copy behavior when the beta profile is off", async () => {
    state.boot!.awsPrivateBeta = false;
    await draw();
    expect(button("Copy Production").disabled).toBe(false);
    expect(hosting().textContent).toBe("Legacy Azure");
    expect(host.textContent).not.toContain("Coming soon");
    await click(button("Create environment"));
    expect(state.plan.mock.calls[0]?.[1].input).toMatchObject({ connectionId: azure.id, copySource: { environmentId: "e1" } });
  });

  it("does not inherit the old account while waiting for the server policy", async () => {
    const beta = state.boot;
    state.boot = undefined;
    await draw();
    expect(button("Create environment").disabled).toBe(true);
    expect(state.estimate).toHaveBeenLastCalledWith("p1", "draft", undefined, undefined);

    state.boot = beta;
    await draw();
    expect(button("Copy Production").disabled).toBe(true);
    expect(hosting().textContent).toBe("Choose a connection");
    expect(state.plan).not.toHaveBeenCalled();
  });

  it("holds a reviewed choice if refreshed bootstrap says the old target is no longer eligible", async () => {
    state.boot!.awsPrivateBeta = false;
    await draw();
    await click(button("Create environment"));
    expect(button("Confirm and create").disabled).toBe(false);

    state.boot = { ...state.boot!, awsPrivateBeta: true };
    await draw();
    expect(hosting().textContent).toBe("Choose a connection");
    expect(button("Confirm and create").disabled).toBe(true);
    await click(button("Confirm and create"));
    expect(state.execute).not.toHaveBeenCalled();
    expect(state.estimate).toHaveBeenLastCalledWith("p1", "draft", undefined, undefined);
  });
});

describe("AWS beta lifetime", () => {
  it("shows when the environment expires before creation and sends the chosen lifetime", async () => {
    await draw();
    expect(host.textContent).toContain("Persistent");
    await click(hosting());
    await click(option("Team AWS"));
    const lifetime = host.querySelector<HTMLButtonElement>('button[role="combobox"][aria-label="Lifetime"]')!;
    expect(lifetime.textContent).toBe("Expires in 7 days");
    expect(host.textContent).toContain("Nothing is deleted automatically");
    await click(lifetime);
    await click(option("Expires in 24 hours"));
    await click(button("Create environment"));
    expect(state.plan).toHaveBeenCalledWith("env.create", expect.objectContaining({ input: expect.objectContaining({ connectionId: "aws", lifetimeHours: 24 }) }));
  });
});
