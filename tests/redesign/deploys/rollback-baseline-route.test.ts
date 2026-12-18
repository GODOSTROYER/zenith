import { beforeEach, expect, it, vi } from "vitest";
import type { Deployment, Environment } from "@/lib/domain/types";

const fake = vi.hoisted(() => ({
  read: vi.fn(), scopedDeployment: vi.fn(), scopedEnvironment: vi.fn(), requireWorkspace: vi.fn(),
}));
vi.mock("@/lib/server/context", () => ({
  route: (handler: unknown) => handler,
  scopedDeployment: fake.scopedDeployment,
  scopedEnvironment: fake.scopedEnvironment,
  requireWorkspace: fake.requireWorkspace,
  notFound: () => Object.assign(new Error("Deployment was not found."), { status: 404 }),
}));
vi.mock("@/lib/server/rollback-baseline", () => ({ readRollbackBaseline: fake.read }));
import { GET } from "@/app/api/deployments/[id]/rollback-baseline/route";

const deployment = { id: "dep-1", revisionId: "rev", projectId: "p", environmentId: "env" } as Deployment;
const environment = { id: "env", projectId: "p" } as Environment;
// The wrapper is mocked to test route composition separately from workspace/session middleware.
const read = () => Reflect.apply(GET, undefined, [undefined, { id: deployment.id }]);

beforeEach(() => {
  vi.resetAllMocks();
  fake.requireWorkspace.mockReturnValue({ id: "ws" });
  fake.scopedDeployment.mockReturnValue(deployment);
  fake.scopedEnvironment.mockReturnValue(environment);
  fake.read.mockResolvedValue({ state: "held", reason: "no_previous_revision" });
});

it("uses only the authenticated deployment's related environment, and ties the response to that exact deployment", async () => {
  await expect(read()).resolves.toEqual({
    deploymentId: "dep-1", revisionId: "rev", baseline: { state: "held", reason: "no_previous_revision" },
  });
  expect(fake.scopedDeployment).toHaveBeenCalledWith("dep-1");
  expect(fake.scopedEnvironment).toHaveBeenCalledWith("env");
  expect(fake.read).toHaveBeenCalledWith("ws", deployment, environment);
});

it("does not read any release ledger for a deployment outside the caller's scope", async () => {
  fake.scopedDeployment.mockImplementationOnce(() => { throw Object.assign(new Error("Deployment was not found."), { status: 404 }); });
  await expect(read()).rejects.toMatchObject({ status: 404 });
  expect(fake.read).not.toHaveBeenCalled();
});

it("does not expose a baseline from a sibling project even within the workspace", async () => {
  fake.scopedEnvironment.mockReturnValueOnce({ ...environment, projectId: "sibling" });
  await expect(read()).rejects.toMatchObject({ status: 404 });
  expect(fake.read).not.toHaveBeenCalled();
});
