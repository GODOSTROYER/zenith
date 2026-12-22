import { describe, expect, it } from "vitest";
import type { Deployment, Output } from "@/lib/domain/types";
import { setupDeployView, type SetupDeployInput } from "@/lib/view/setup-deploy";
import { isDeploymentRehearsal, recordedVerification } from "@/lib/view/deployment-result";
import { releaseAddress } from "@/lib/view/deploys-run";
import { atlas, step } from "../view/fixtures";

const base = {
  id: "deploy-1", projectId: "project-1", environmentId: "env-1", revisionId: "rev-1", status: "succeeded" as const,
  steps: [], outputs: [],
};
const env = { id: "env-1", name: "preview", deployedRevisionId: "rev-1" };
const url: Output = { key: "url:web", label: "web", value: "https://example.test", kind: "url", targetId: "web" };
const run = (d: Partial<Deployment> = {}, more: Partial<SetupDeployInput> = {}) =>
  setupDeployView({ deployment: { ...base, ...d }, environment: env, projectId: base.projectId, revisionNumber: 1, ...more });

describe("what a completed deployment actually establishes", () => {
  it.each(["sandbox", "localstack"])("identifies a %s rehearsal; no public/cost claim follows from success", (provider) => {
    const view = run({}, { provider });
    expect(view).toMatchObject({ state: "completed", title: "Rehearsal completed for revision 1", status: { word: "Rehearsed" }, website: { state: "not_published" } });
    expect(view.subtitle).toContain("No verification steps were recorded.");
  });
  it("a provider workflow is not relabelled as a rehearsal by today's environment or draft pricing", () => {
    const view = run({ executor: "workflow" }, { provider: "sandbox", changeset: { cost: {
      basis: "catalog", provider: "sandbox", region: "local", simulated: true, label: "rehearsal estimate",
      currentMonthlyUsd: 1, sharedMonthlyUsd: 0, perNodeMonthlyUsd: {},
    } } });
    expect(view).toMatchObject({ simulated: false, title: "Deployment run completed for revision 1", website: { state: "unverified" } });
  });
  it("an output and completed verification still do not prove the public URL serves this revision", () => {
    const view = run({ executor: "workflow", outputs: [{ ...url, simulated: false }], steps: [step(1,"verify","done")] },
      { provider: "aws", manifest: atlas() });
    expect(view.website?.state).toBe("unverified");
    expect(view.subtitle).toContain("One verification step completed.");
    expect(JSON.stringify(view)).not.toContain(url.value);
  });
  it("ignores mutable cost estimates when execution provenance is missing", () => {
    expect(run({}, { provider: undefined }).website?.state).toBe("unverified");
    expect(isDeploymentRehearsal({ outputs: [{ ...url, simulated: true }, { ...url, simulated: false }] })).toBe(false);
    expect(isDeploymentRehearsal({ outputs: [{ ...url, simulated: true }] })).toBe(true);
  });
  it("reports a historical revision instead of falsely showing its former public site", () => {
    expect(run({}, { environment: { ...env, deployedRevisionId: "rev-2" } }).website?.state).toBe("not_current");
  });
  it("won't use an unrelated environment to mark the run superseded or simulated", () => {
    expect(run({}, { environment: { ...env, id: "elsewhere", deployedRevisionId: "rev-2" }, provider: "sandbox" })).toMatchObject({
      simulated: false, envName: "", website: { state: "unverified" },
    });
  });
  it("doesn't expose any deployment state for an unrelated project", () => {
    expect(run({}, { projectId: "project-2" })).toMatchObject({ state: "not_found" });
    expect(run({}, { projectId: "project-2" }).website).toBeUndefined();
  });
  it.each(["no_route", "no_https", "unbound"] as const)("gives a next step for a revision with %s", state => {
    const manifest = atlas();
    if (state === "no_route") manifest.routes = [];
    if (state === "no_https") manifest.routes = manifest.routes.map((route) => ({ ...route, tls: false }));
    if (state === "unbound") manifest.bindings = manifest.bindings.filter((binding) => !manifest.routes.some((route) => route.id === binding.from));
    expect(run({}, { manifest }).website?.state).toBe(state);
  });
  it("distinguishes skipped, partial and unrecorded verification from an application health check", () => {
    expect(recordedVerification([])).toBe("No verification steps were recorded.");
    expect(recordedVerification([step(1, "verify", "skipped")])).toBe("All verification steps were skipped.");
    expect(recordedVerification([step(1, "verify", "done"),step(2, "verify", "skipped")])).toBe("1 of 2 verification steps completed.");
  });
  it.each(["planning", "applying", "verifying", "awaiting_approval", "rolling_back", "failed", "cancelled", "rolled_back"] as const)(
    "offers no public site or premature success while %s", status => {
      const view = run({ status, outputs: [url] }, { provider: "aws" });
      expect(view.state).not.toBe("completed");
      expect(view.website).toBeUndefined();
    });
  it("identifies a rehearsal before it completes, and does not call its previous revision live on failure", () => {
    expect(run({ status: "verifying" }, { provider: "sandbox" }).title).toBe("Rehearsing deployment");
    const view = run({ status: "failed", error: "Build step failed", previousRevisionId: "rev-2" },
      { provider: "sandbox", previousRevisionNumber: 2, environment: { ...env, deployedRevisionId: "rev-2" } });
    expect(view).toMatchObject({ title: "Rehearsal stopped", canRetry: true });
    expect(view.subtitle).toContain("still points to revision 2");
  });
});

describe("reported addresses on the legacy result card", () => {
  it("keeps URLs and manifest hostnames inspectable, never openable public proof", () => {
    expect(releaseAddress([url], null, false, base.id)).toEqual({ host: "example.test", source: "output", simulated: false });
    expect(releaseAddress([{ ...url, kind: "hostname" }], null, false, base.id)).not.toHaveProperty("previewHref");
    expect(releaseAddress([], atlas(), false, base.id)).not.toHaveProperty("previewHref");
    expect(releaseAddress([], null)).toBeNull();
  });
  it("never displays provider credentials, paths, query values or arbitrary labels", () => {
    const secret = "private-value";
    const host = releaseAddress([{ ...url, label: "web — do-not-display", value: `https://app.test/path/${secret}?token=${secret}` }]);
    expect(host?.host).toBe("app.test");
    const withheld = releaseAddress([{ ...url, value: `https://user:${secret}@app.test` }]);
    expect(withheld?.host).toBe("Address withheld");
    expect(JSON.stringify(withheld)).not.toContain(secret);
    expect(withheld).not.toHaveProperty("previewHref");
  });
  it("keeps the same-run simulated service preview separate from public-site publication", () => {
    const local = { ...url, value: "/preview/deploy-1/web", simulated: true };
    expect(releaseAddress([local], null, true, "deploy-1")?.previewHref).toBe("/preview/deploy-1/web");
    for (const item of [{ ...local, targetId: "other" }, { ...local, value: url.value }, { ...local, simulated: false }])
      expect(releaseAddress([item], null, true, "deploy-1")).not.toHaveProperty("previewHref");
    expect(releaseAddress([local], null, true, "deploy-2")).not.toHaveProperty("previewHref");
  });
});
