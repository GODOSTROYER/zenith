/** The image workflow: by hand only, no write permission while building, and no push until the owner enables it. */
import fs from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

interface Step { name?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown>; "continue-on-error"?: boolean }
interface Job { if?: string; needs?: string; environment?: string; "timeout-minutes": number; permissions?: Record<string, string>; strategy?: { matrix: { include: Array<{ arch: string; runner: string }> } }; steps: Step[] }
const read = (file: string): string => fs.readFileSync(path.join(process.cwd(), file), "utf8");
const source = read(".github/workflows/images.yml");
const code = source.split(/\r?\n/).filter(line => !line.trim().startsWith("#")).join("\n");
const workflow = load(source) as { on: Record<string, unknown>; permissions: unknown; jobs: Record<string, Job> };
const { build, publish } = workflow.jobs;
const scripts = (job: Job): string => job.steps.map(step => step.run ?? "").join("\n");

describe("images workflow", () => {
  it("runs only by hand", () => {
    expect(Object.keys(workflow.on)).toEqual(["workflow_dispatch"]);
    expect(Object.keys(workflow.jobs)).toEqual(["build", "publish"]);
  });
  it("builds read-only and pushes nothing from the build job", () => {
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(build.permissions).toBeUndefined();
    expect(scripts(build)).not.toMatch(/--push|docker (?:login|push)|type=registry|push=true|skopeo|ghcr\.io/);
    expect(scripts(build)).toContain("type=oci,dest=");
  });
  it("publishes only when the owner has enabled it, in a protected environment, with package rights and no more", () => {
    expect(publish.if).toBe("${{ vars.ZENITH_IMAGES_PUBLISH == 'enabled' }}");
    expect(publish.needs).toBe("build");
    expect(publish.environment).toBe("images");
    expect(publish.permissions).toEqual({ actions: "read", packages: "write" });
    expect(code).not.toMatch(/secrets\.|id-token|contents: write|continue-on-error/);
  });
  it("refuses to push an image while an anonymous reader is accepted", () => {
    const at = (name: string): number => publish.steps.findIndex(step => step.name === name);
    expect(at("The packages are private")).toBeGreaterThan(-1);
    expect(at("The packages are private")).toBeLessThan(at("Publish and print the installer input"));
    expect(publish.steps.filter(step => /skopeo copy|imagetools create/.test(step.run ?? "")).map(step => step.name)).toEqual(["Publish and print the installer input"]);
  });
  it("builds both architectures on native runners, with the release's dependency gates, SBOM and provenance", () => {
    expect(build.strategy!.matrix.include).toEqual([{ arch: "amd64", runner: "ubuntu-24.04" }, { arch: "arm64", runner: "ubuntu-24.04-arm" }]);
    expect(code).not.toMatch(/qemu|binfmt/i);
    for (const tool of ["scripts/ci/lockfile-integrity.mjs", "scripts/ci/security-audit.mjs", "scripts/supply-chain/sbom.mjs", "scripts/ci/vulnerability-triage.mjs", "scripts/supply-chain/release.mjs provenance"]) expect(scripts(build)).toContain(tool);
    for (const file of ["Dockerfile", "docker/worker.Dockerfile --target production", "deploy/self-hosted/migrations.Dockerfile"]) expect(scripts(build)).toContain(file);
  });
  it("prints exactly the image fields the installer reads", () => {
    const example = JSON.parse(read("deploy/self-hosted/production.input.example.json")) as { images: Record<string, string> };
    expect(Object.keys(example.images)).toEqual(["api", "worker", "migration"]);
    expect(scripts(publish)).toContain("{images: {api: $api, worker: $worker, migration: $migration}}");
  });
});
