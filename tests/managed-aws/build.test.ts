/** Links, output verification, publishing and the build port, against the modelled account. */
import { createHash } from "node:crypto";
import { mkdtemp, open as openFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureData, ensureIdentity } from "@/lib/managed-aws/environment";
import { BUILD_TIMEOUT_SEC, createManagedAwsBuildPort, MANAGED_AWS_BUILD_PROFILE, storeManagedSource, sweepBuildTasks } from "@/lib/managed-aws/build/launch";
import { verifyOciArchive } from "@/lib/managed-aws/build/oci";
import { presignS3 } from "@/lib/managed-aws/build/presign";
import { HANDOFF_SESSION_SEC } from "@/lib/managed-aws/session";
import { FakeAccount } from "./_support/account";
import { A, B, bindingFor, TARGET } from "./_support/config";
import { image, sha, tar, type ImageParts } from "./_support/oci";
import { grantFor, open, sessionsFor, world, type World } from "./_support/run";
import { reviewedTargetOf } from "@/lib/managed-aws/target";

let dir: string;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "zenith-managed-test-")); });
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("signed links", () => {
  it("match the worked example in the S3 documentation", () => {
    const link = presignS3({ method: "GET", bucket: "examplebucket", key: "test.txt", region: "us-east-1", host: "examplebucket.s3.amazonaws.com", expiresSec: 86400, now: new Date("2013-05-24T00:00:00Z"), credentials: { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" } });
    expect(new URL(link).searchParams.get("X-Amz-Signature")).toBe("aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404");
  });
  it("die with a session that outlives the build", () => { expect(HANDOFF_SESSION_SEC).toBeGreaterThan(BUILD_TIMEOUT_SEC + 600); expect(HANDOFF_SESSION_SEC).toBeLessThanOrEqual(3600); });
});

describe("build output", () => {
  let n = 0;
  const verify = async (bytes: Buffer) => {
    const path = join(dir, `${n++}.tar`); await writeFile(path, bytes);
    const file = await openFile(path, "r");
    try { return await verifyOciArchive(file, bytes.length); } finally { await file.close(); }
  };
  it("accepts one plain linux/amd64 image", async () => { await expect(verify(image())).resolves.toMatchObject({ user: "app", layers: [{ digest: sha("layer bytes") }] }); });
  const other = Buffer.from("other bytes");
  it.each<[string, Buffer | ImageParts]>([
    ["nothing", Buffer.alloc(1024)], ["random bytes", Buffer.alloc(4096, 7)], ["a missing end marker", tar([{ name: "oci-layout", body: Buffer.from("{}") }], false)],
    ["a truncated entry", tar([{ name: "oci-layout", size: 1 << 20 }])], ["a damaged header", tar([{ name: "oci-layout", badSum: true }])],
    ["a symbolic link", { extra: [{ name: "index.json", type: "2" }] }], ["a hard link", { extra: [{ name: "x", type: "1" }] }], ["a long-name entry", { extra: [{ name: "x", type: "L" }] }],
    ["a parent path", { extra: [{ name: "../x", body: other }] }], ["an absolute path", { extra: [{ name: "/etc/x", body: other }] }], ["an unexpected file", { extra: [{ name: "manifest.json", body: other }] }],
    ["a duplicate file", { extra: [{ name: "oci-layout", body: Buffer.from("{}") }] }], ["an unused part", { extra: [{ name: `blobs/sha256/${"a".repeat(64)}`, body: other }] }],
    ["a missing layer", { drop: "layer" }], ["a missing config", { drop: "config" }], ["no index", { drop: "index.json" }], ["no layout marker", { drop: "oci-layout" }],
    ["a replaced layer", { swap: { layer: Buffer.from("LAYER bytes") } }], ["a replaced config", { swap: { config: other } }], ["a replaced manifest", { swap: { manifest: other } }],
    ["two images", { index: { manifests: [{}, {}] } }], ["no image", { index: { manifests: [] } }],
    ["another architecture", { config: { architecture: "arm64" } }], ["another system", { config: { os: "windows" } }], ["layers that disagree", { config: { rootfs: { type: "layers", diff_ids: [] } } }], ["a malformed user", { config: { config: { User: 0 } } }],
    ["a foreign layer", { layerDescriptor: { mediaType: "application/vnd.docker.image.rootfs.foreign.diff.tar.gzip" } }], ["a layer with links", { layerDescriptor: { urls: ["https://example.com/x"] } }], ["a wrong layer size", { layerDescriptor: { size: 5 } }], ["a bad digest", { layerDescriptor: { digest: "md5:x" } }],
    ["a subject", { manifest: { subject: {} } }], ["another manifest type", { manifest: { mediaType: "application/vnd.oci.image.index.v1+json" } }],
  ])("refuses %s", async (_n, what) => { await expect(verify(Buffer.isBuffer(what) ? what : image(what))).rejects.toMatchObject({ code: "artifact_refused" }); });
});

describe("build port", () => {
  let account: FakeAccount, w: World, clock: number;
  const archive = Buffer.from("approved source"), sourceDigest = createHash("sha256").update(archive).digest("hex");
  const ctx = (scope = A) => ({ workspaceId: scope.workspaceId, environmentId: scope.environmentId, operationId: "op_1", signal: new AbortController().signal }) as never;
  const port = (scope = A) => createManagedAwsBuildPort({ operation: () => sessionsFor(account, w).open({ grant: grantFor(scope, "deployment.deploy", { exp: Math.floor(clock / 1000) + 7200 }), scope, reviewed: reviewedTargetOf(bindingFor(scope)) }), now: () => new Date(clock), pollMs: 0, workDir: dir });
  const input = (over: Record<string, unknown> = {}, source: Record<string, unknown> = {}) => ({ service: { address: "service.web" }, pipeline: { address: "build.web", spec: { source: { repo: "r", ref: "main", ...source }, output: { registry: "registry.web" }, location: "customer_account" } }, registry: { address: "registry.web" }, source: { s3Key: `builds/${bindingFor(A).resourceKey}/source/${sourceDigest}.tar.gz`, digest: sourceDigest, bucket: TARGET.buildBucket }, idempotencyKey: "build-1", ...over }) as never;
  const task = () => [...account.tasks.values()].at(-1);
  const job = () => JSON.parse(task().overrides.containerOverrides[0].environment[0].value);
  const end = (exitCode?: number) => { const t = task(); t.lastStatus = t.desiredStatus = "STOPPED"; t.stoppedAt = new Date(clock); if (exitCode !== undefined) t.containers[0].exitCode = exitCode; };
  const wait = (buildId: string, timeoutMs = 60_000) => port().waitForBuild(ctx(), { buildId }, { timeoutMs });

  beforeEach(async () => {
    account = new FakeAccount(); w = world(A, B); clock = Date.now(); w.now = account.now = () => new Date(clock);
    for (const s of [A, B]) { const op = await open(account, w, s); await ensureIdentity(op); await ensureData(op); await storeManagedSource(op, archive, sourceDigest); }
  });

  it("builds, verifies and publishes by digest into its own repository", async () => {
    const { buildId } = await port().startBuild(ctx(), input());
    expect(account.followLink(job().sourceUrl, "GET")).toEqual(archive);
    expect(job()).toMatchObject({ version: 1, sourceDigest, contextDir: ".", dockerfile: "Dockerfile", proxyUrl: TARGET.buildProxyUrl });
    account.followLink(job().outputUrl, "PUT", image()); end(0);
    const result = await wait(buildId);
    expect(result).toMatchObject({ status: "succeeded", attestation: { builderImage: TARGET.builderImage, isolation: { profileId: MANAGED_AWS_BUILD_PROFILE.id, identity: { deployCredentials: "absent" }, network: { egress: "allowlisted", allowlistDigest: TARGET.buildEgressDigest } } } });
    expect(result.imageUri).toMatch(new RegExp(`/zenith-managed/${bindingFor(A).resourceKey}@${result.digest}$`));
    expect([...account.repositories.get(`zenith-managed/${bindingFor(A).resourceKey}`).images.keys()]).toEqual([result.digest]);
    expect(account.repositories.get(`zenith-managed/${bindingFor(B).resourceKey}`).images.size).toBe(0);
    expect([...account.objects.keys()].some(k => k.endsWith("image.tar"))).toBe(false);
    expect((await readdir(dir)).filter(f => f.startsWith("zenith-managed-image-"))).toEqual([]);
    expect(account.denied).toEqual([]);
  });

  it("gives the builder no identity, no secret and no other object", async () => {
    await port().startBuild(ctx(), input());
    const d = account.definitions.get(task().taskDefinitionArn), c = d.containerDefinitions[0];
    expect(d).not.toHaveProperty("taskRoleArn");
    expect([c.privileged, c.secrets, c.environment, d.volumes]).toEqual([false, undefined, undefined, undefined]);
    expect(JSON.stringify(task().overrides)).not.toMatch(/SecretAccessKey|AWS_SECRET|taskRole/);
    const other = new URL(job().outputUrl); other.pathname = `/builds/${bindingFor(B).resourceKey}/x/image.tar`;
    expect(() => account.followLink(other.href, "PUT", archive)).toThrow("AccessDenied");
    const theirs = new URL(job().sourceUrl); theirs.pathname = `/builds/${bindingFor(B).resourceKey}/source/${sourceDigest}.tar.gz`;
    expect(() => account.followLink(theirs.href, "GET")).toThrow("AccessDenied");
  });

  it("launches once per key, and never repeats a launch it cannot account for", async () => {
    const first = await port().startBuild(ctx(), input());
    expect(await port().startBuild(ctx(), input())).toEqual(first);
    expect(account.calls.filter(c => c === "ECS.RunTask")).toHaveLength(1);
    expect((await port().startBuild(ctx(), input({ idempotencyKey: "build-2" }))).buildId).not.toBe(first.buildId);
    account.inject = name => (name === "ECS.RunTask" ? "ConflictException" : undefined);
    await expect(port().startBuild(ctx(), input({ idempotencyKey: "build-3" }))).rejects.toThrow("was not repeated");
  });

  it("stops a build that never finishes and reports a timeout, not a failure or success", async () => {
    const { buildId } = await port().startBuild(ctx(), input());
    let polls = 0;
    account.inject = name => { if (name === "ECS.DescribeTasks" && ++polls % 2) clock += 200_000; return undefined; };
    await expect(wait(buildId, BUILD_TIMEOUT_SEC * 1000)).resolves.toMatchObject({ status: "timed_out" });
    expect(task().lastStatus).toBe("STOPPED");
  });
  it("sweeps forgotten builds and leaves recent ones", async () => {
    await port().startBuild(ctx(), input()); clock += 60_000;
    const op = await open(account, w, A);
    expect(await sweepBuildTasks(op, new Date(clock))).toEqual({ stopped: 0 });
    expect(await sweepBuildTasks(op, new Date(clock + (BUILD_TIMEOUT_SEC + 400) * 1000))).toEqual({ stopped: 1 });
  });

  it("reports a failing build, and a build whose output is refused, as failed", async () => {
    let { buildId } = await port().startBuild(ctx(), input()); end(1);
    await expect(wait(buildId)).resolves.toMatchObject({ status: "failed", detail: expect.stringContaining("exit code 1") });
    ({ buildId } = await port().startBuild(ctx(), input({ idempotencyKey: "k2" }))); end();
    await expect(wait(buildId)).resolves.toMatchObject({ status: "failed" });
    ({ buildId } = await port().startBuild(ctx(), input({ idempotencyKey: "k3" }))); account.followLink(job().outputUrl, "PUT", image({ swap: { layer: Buffer.from("LAYER bytes") } })); end(0);
    await expect(wait(buildId)).resolves.toMatchObject({ status: "failed", detail: expect.stringContaining("refused") });
    expect(account.repositories.get(`zenith-managed/${bindingFor(A).resourceKey}`).images.size).toBe(0);
  });

  it("treats a build it can no longer see as unknown", async () => {
    const { buildId } = await port().startBuild(ctx(), input()); account.tasks.clear();
    await expect(wait(buildId)).rejects.toThrow("unknown");
  });

  it("refuses output of a task that did not run as planned", async () => {
    const changes: ((t: Record<string, never>, d: Record<string, never>) => void)[] = [
      t => { t.overrides = { ...(t.overrides as object), taskRoleArn: "arn:x" } as never; }, t => { t.enableExecuteCommand = true as never; }, t => { (t.containers as { imageDigest: string }[])[0].imageDigest = `sha256:${"0".repeat(64)}`; },
      t => { t.attachments = [{ details: [{ name: "subnetId", value: TARGET.appSubnetIds[0] }] }] as never; }, (_t, d) => { d.taskRoleArn = "arn:x" as never; }, (_t, d) => { (d.containerDefinitions as { image: string }[])[0].image = "x"; },
    ];
    for (const [i, change] of changes.entries()) {
      const { buildId } = await port().startBuild(ctx(), input({ idempotencyKey: `c${i}` }));
      account.followLink(job().outputUrl, "PUT", image()); end(0); change(task(), account.definitions.get(task().taskDefinitionArn));
      await expect(wait(buildId), `change ${i}`).rejects.toThrow("did not run as planned");
    }
  });

  it("refuses another environment's source, paths outside the context and a foreign context", async () => {
    const s = (over: object) => ({ source: { s3Key: `builds/${bindingFor(A).resourceKey}/source/${sourceDigest}.tar.gz`, digest: sourceDigest, bucket: TARGET.buildBucket, ...over } });
    for (const over of [s({ s3Key: `builds/${bindingFor(B).resourceKey}/source/${sourceDigest}.tar.gz` }), s({ digest: "0".repeat(64) }), s({ bucket: "other-bucket" })]) await expect(port().startBuild(ctx(), input(over))).rejects.toThrow("approved source");
    for (const source of [{ dockerfile: "../Dockerfile" }, { dockerfile: "/etc/passwd" }, { contextDir: "../x" }, { contextDir: "app", contextDigest: sourceDigest, dockerfile: "Dockerfile" }]) await expect(port().startBuild(ctx(), input({}, source)), JSON.stringify(source)).rejects.toThrow();
    await expect(port().startBuild(ctx(B), input())).rejects.toThrow("another environment");
    expect(account.tasks.size).toBe(0);
    const op = await open(account, w, A);
    await expect(storeManagedSource(op, archive, "0".repeat(64))).rejects.toThrow("does not match its digest");
  });
});
