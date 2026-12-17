import { describe, expect, it } from "vitest";
import { isNodeDeployed, primaryEnvironment, projectStatus, serviceStatus, type HealthPayloadLike } from "@/lib/view";
import { atlas, res, svc } from "./fixtures";

const env = { deployedRevisionId: "rev2" };
const health = (h: HealthPayloadLike["services"], simulated = true): HealthPayloadLike => ({ simulated, services: h });

describe("serviceStatus", () => {
  const web = svc("web");
  it("Linked for referenced and external nodes, before anything else", () => {
    expect(serviceStatus({ node: svc("x", { ownership: "external" }), nodeType: "service", environment: undefined }).state).toBe("linked");
    expect(serviceStatus({ node: res("db", "postgres", { ownership: "referenced" }), nodeType: "resource", environment: env }).label).toBe("Linked");
  });
  it("Not deployed when the environment never was", () => {
    expect(serviceStatus({ node: web, nodeType: "service", environment: {} })).toMatchObject({ state: "not_deployed", label: "Not deployed", tone: "idle" });
  });
  it("Planned when the node is not in the deployed revision", () => {
    expect(serviceStatus({ node: web, nodeType: "service", environment: env, pendingOp: "create" }).state).toBe("planned");
    const deployed = { ...atlas(), services: [] };
    expect(serviceStatus({ node: web, nodeType: "service", environment: env, deployedManifest: deployed }).state).toBe("planned");
  });
  it("reads health: online, degraded, crashed — and carries simulated", () => {
    const ok = serviceStatus({ node: web, nodeType: "service", environment: env, health: health({ web: { status: "ok", replicasReady: 2, replicasDesired: 2, reason: "fine" } }) });
    expect(ok).toEqual({ state: "online", label: "Online", tone: "ok", simulated: true, healthChecked: true, reason: "fine", replicas: "2/2 ready" });
    expect(serviceStatus({ node: web, nodeType: "service", environment: env, health: health({ web: { status: "degraded", replicasReady: 1, replicasDesired: 2 } }) }).state).toBe("degraded");
    const crashed = serviceStatus({ node: web, nodeType: "service", environment: env, health: health({ web: { status: "degraded", replicasReady: 0, replicasDesired: 2 } }, false) });
    expect(crashed).toMatchObject({ state: "crashed", tone: "err", simulated: false });
  });
  it("says Deployed, not Online, when there is no health answer", () => {
    expect(serviceStatus({ node: web, nodeType: "service", environment: env })).toMatchObject({ state: "online", label: "Deployed", tone: "idle", simulated: false, healthChecked: false });
  });
  it("marks a managed resource provisioned without calling it healthy", () => {
    const s = serviceStatus({ node: res("pg", "postgres"), nodeType: "resource", environment: env, health: health({}) });
    expect(s).toMatchObject({ label: "Provisioned", tone: "idle", simulated: false, healthChecked: false });
    expect(s.reason).toMatch(/Not health-checked/);
  });
  it("isNodeDeployed prefers the deployed manifest over the changeset op", () => {
    expect(isNodeDeployed("pg", atlas(), "create")).toBe(true);
    expect(isNodeDeployed("pg", undefined, "update")).toBe(true);
    expect(isNodeDeployed("pg", null, "create")).toBe(false);
  });
});

describe("projectStatus", () => {
  const m = atlas();
  it("Empty when the manifest has no services or resources", () => {
    expect(projectStatus({ manifest: { ...m, services: [], resources: [] }, environment: env }).label).toBe("Empty");
  });
  it("follows the newest deployment, then the deployed revision", () => {
    expect(projectStatus({ manifest: m, environment: env }).label).toBe("Online");
    expect(projectStatus({ manifest: m, environment: {} }).label).toBe("Not deployed");
    expect(projectStatus({ manifest: m, environment: env, latestDeployment: { status: "failed" } }).label).toBe("Failed");
    expect(projectStatus({ manifest: m, environment: env, latestDeployment: { status: "applying" } }).state).toBe("deploying");
    expect(projectStatus({ manifest: m, environment: env, latestDeployment: { status: "awaiting_approval" } }).state).toBe("needs_approval");
    expect(projectStatus({ manifest: m, environment: env, latestDeployment: { status: "succeeded" } }).state).toBe("online");
  });
  it("primaryEnvironment picks production first", () => {
    expect(primaryEnvironment([{ class: "staging" as const, id: "s" }, { class: "production" as const, id: "p" }])?.id).toBe("p");
    expect(primaryEnvironment([{ class: "sandbox" as const, id: "x" }])?.id).toBe("x");
    expect(primaryEnvironment([])).toBeUndefined();
  });
});
