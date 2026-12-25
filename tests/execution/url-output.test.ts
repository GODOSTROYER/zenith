/** What a deployment shows as its address when the application is verified more than once, and before it was proven. File store only. */
import { beforeEach, describe, expect, it } from "vitest";
import type { Deployment, Manifest, Output } from "@/lib/domain/types";
import { primaryDomain } from "@/lib/view/project-views-overview";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-review2-url-", { fast: true });
const { q, resetDb, save } = await import("@/lib/db/store");
const { createProductPort } = await import("@/lib/execution/product-port");

const at = "2026-09-30T12:00:00.000Z", HOST = "app.atlas.zenith.test";
const manifest: Manifest = { version: 1, resources: [],
  services: [{ id: "s1", name: "web", kind: "web", source: { type: "image", image: "x:1" }, size: "small", replicas: 1, port: 3000, env: [], ownership: "managed" }],
  routes: [{ id: "rt", host: HOST, pathPrefix: "/", tls: true, managedDns: true }], bindings: [{ id: "b", from: "rt", to: "s1", capability: "http" }] };
const author = { type: "user" as const, id: "u1", name: "You" };
const base = { workspaceId: "ws", environmentId: "env", deploymentId: "dep" };
// The two rows verifyApplication writes for one host: same key, same value.
const row = (kind: "url" | "text"): Output => ({ key: `url:${HOST}`, label: HOST, value: `https://${HOST}/`, kind, targetId: `dns_record/${HOST}` }) as Output;

beforeEach(() => {
  resetDb({
    workspaces: [{ id: "ws", name: "A", slug: "a", createdAt: at }],
    connections: [{ id: "conn", workspaceId: "ws", provider: "aws", label: "AWS", region: "us-east-1", status: "healthy", grantedPermissions: [], createdAt: at }],
    projects: [{ id: "p", workspaceId: "ws", name: "A", slug: "a", workingManifest: manifest, createdAt: at, origin: { type: "blank" } }],
    environments: [{ id: "env", projectId: "p", name: "production", class: "production", connectionId: "conn", region: "us-east-1", policies: { approvalRequired: false, allowStatefulDeletion: false }, baseDomain: "atlas.zenith.test", createdAt: at }],
    revisions: [{ id: "rev", projectId: "p", number: 1, manifest, message: "one", author, createdAt: at }],
    deployments: [{ id: "dep", projectId: "p", environmentId: "env", revisionId: "rev", status: "verifying", steps: [], outputs: [], changeSummary: "", estCostDeltaUsd: 0, actor: author, createdAt: at } as Deployment],
  });
  save();
});

describe("the address a deployment shows", () => {
  const port = createProductPort();
  it("a later check that did not prove the hostname withdraws the link", async () => {
    await port.recordOutputs({ ...base, outputs: [row("url")] });
    await port.recordOutputs({ ...base, outputs: [row("text")] });
    expect(q.deployment("dep")!.outputs.map((o) => o.kind)).toEqual(["text"]);
  });
  it("a later proof replaces an unproven note", async () => {
    await port.recordOutputs({ ...base, outputs: [row("text")] });
    await port.recordOutputs({ ...base, outputs: [row("url")] });
    expect(q.deployment("dep")!.outputs.map((o) => o.kind)).toEqual(["url"]);
  });
  it("the overview does not link a hostname the deployment reports as unproven", () => {
    expect(primaryDomain(manifest, [row("text")])).toBeNull();
  });
});
