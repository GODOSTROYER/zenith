/**
 * Manual management mode archive: the real execution-plane compile, packaged.
 * No compiler, driver or assembler is mocked; the archive is parsed back with
 * an independent reader (and the system `tar`, when present).
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { Environment } from "@/lib/domain/types";
import { buildWorkspace, compileGraph, providerSetFor } from "@/lib/execution/compile";
import type { ExecContext } from "@/lib/execution/context";
import { scopeOf } from "@/lib/execution/runtime";
import { baseTags } from "@/lib/execution/session";
import { buildManualArchive, compileManualWorkspace, ManualExportError, resolveManualTarget, tarBytes, TarPathError, type ManualExportInput } from "@/lib/manual-export";
import { platformDriverLookup } from "@/lib/platform/driver-lookup";
import { expandManifest, upgradeManifest } from "@/lib/resources";
import { assembleWorkspace } from "@/lib/tofu/workspace";
import { realisticManifest, SECRET_CANARY } from "../providers/aws/drivers/_integration";
import { providerConnection } from "../execution/fakes/fixtures";
import { FakeProduct } from "../execution/fakes/product";
import { FakeEvents, FakeOps } from "../execution/fakes/store";

/* --------------------------------- tar reader -------------------------------- */

interface Entry { path: string; type: string; mode: number; mtime: number; content: string }

function parseTarGz(bytes: Buffer): Entry[] {
  const tar = gunzipSync(bytes);
  expect(tar.length % 512).toBe(0);
  const out: Entry[] = [];
  const str = (b: Buffer, o: number, l: number) => { const s = b.subarray(o, o + l); const end = s.indexOf(0); return s.subarray(0, end < 0 ? l : end).toString("ascii"); };
  const oct = (b: Buffer, o: number, l: number) => parseInt(str(b, o, l).trim() || "0", 8);
  let offset = 0;
  for (;;) {
    const h = tar.subarray(offset, offset + 512);
    if (h.every((x) => x === 0)) {
      expect(tar.subarray(offset + 512, offset + 1024).every((x) => x === 0)).toBe(true); // two zero blocks end the archive
      break;
    }
    const sum = [...h].reduce((acc, byte, i) => acc + (i >= 148 && i < 156 ? 0x20 : byte), 0);
    expect(oct(h, 148, 8)).toBe(sum);
    expect(str(h, 257, 6)).toBe("ustar");
    const prefix = str(h, 345, 155);
    const name = str(h, 0, 100);
    const size = oct(h, 124, 12);
    const content = tar.subarray(offset + 512, offset + 512 + size).toString("utf8");
    out.push({ path: prefix ? `${prefix}/${name}` : name, type: String.fromCharCode(h[156]), mode: oct(h, 100, 8), mtime: oct(h, 136, 12), content });
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

/* --------------------------------- fixtures ---------------------------------- */

const AT = new Date("2026-12-01T10:00:00.000Z");
const REGION = "us-east-1";

function environment(over: Partial<Environment> = {}): Environment {
  return {
    id: "env-manual-stg", projectId: "prj-manual", name: "staging", class: "staging", connectionId: "conn-sbx",
    region: "local-1", policies: { approvalRequired: false, allowStatefulDeletion: false }, baseDomain: "acme.io",
    createdAt: AT.toISOString(), managementMode: "manual", target: { provider: "aws", region: REGION, selectedAt: AT.toISOString(), monthlyUsd: 212.4, catalogVersion: "2026-11" },
    ...over,
  };
}

function input(over: Partial<ManualExportInput> = {}): ManualExportInput & { generatedAt: Date } {
  return {
    workspace: { id: "ws-manual", name: "Acme", slug: "acme" },
    project: { id: "prj-manual", name: "Atlas", slug: "atlas" },
    environment: environment(),
    connection: { provider: "sandbox", region: "local-1" },
    manifest: realisticManifest(),
    source: { kind: "revision", revisionId: "rev-7", number: 7 },
    generatedAt: AT,
    ...over,
  };
}

/** The execution plane's path, called directly: expand → compileGraph → assembleWorkspace. */
function referenceWorkspace(i = input()) {
  const env = i.environment;
  const graph = expandManifest(upgradeManifest(i.manifest as never, { provider: "aws", region: REGION, policies: env.policies }), {
    id: env.id, name: env.name, class: env.class, provider: "aws", region: REGION, baseDomain: env.baseDomain,
  });
  const product = { workspace: i.workspace, project: i.project, environment: { id: env.id, name: env.name, class: env.class, provider: "aws" as const, region: REGION, baseDomain: env.baseDomain, connectionId: env.connectionId, policies: env.policies } };
  const tags = baseTags({ workspaceId: i.workspace.id, environmentId: env.id, product });
  const { fragments } = compileGraph({ graph, environmentId: env.id, region: REGION, tags, drivers: platformDriverLookup });
  return { graph, product, ws: assembleWorkspace({ graph, fragments, providerSet: providerSetFor("aws"), region: REGION, tags, backend: { kind: "local", path: "terraform.tfstate" } }) };
}

/* ----------------------------------- tests ----------------------------------- */

describe("manual-mode OpenTofu archive", () => {
  const archive = buildManualArchive(input());
  const entries = parseTarGz(archive.bytes);
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const dir = "zenith-atlas-staging";

  it("is a valid tar.gz with the workspace files and a README under one top folder", () => {
    expect(archive.filename).toBe(`${dir}.tar.gz`);
    expect(entries.map((e) => e.path)).toEqual([
      `${dir}/`, `${dir}/README.md`, `${dir}/backend.tf.json`, `${dir}/main.tf.json`, `${dir}/providers.tf.json`, `${dir}/versions.tf.json`,
      `${dir}/.terraform.lock.hcl`, `${dir}/.gitignore`, `${dir}/zenith-workspace.json`,
    ]);
    expect(archive.paths).toEqual(entries.map((e) => e.path));
    expect(byPath.get(`${dir}/`)!.type).toBe("5");
    for (const e of entries) {
      expect(e.mtime).toBe(AT.getTime() / 1000);
      if (e.type === "0") expect(e.mode).toBe(0o644);
    }
    for (const f of ["backend.tf.json", "main.tf.json", "providers.tf.json", "versions.tf.json", "zenith-workspace.json"]) expect(() => JSON.parse(byPath.get(`${dir}/${f}`)!.content)).not.toThrow();
  });

  it("the system tar reads it back identically, when tar is installed", () => {
    const probe = spawnSync("tar", ["--version"], { encoding: "utf8" });
    if (probe.status !== 0) return;
    const tmp = mkdtempSync(path.join(tmpdir(), "zenith-manual-"));
    try {
      const file = path.join(tmp, archive.filename);
      writeFileSync(file, archive.bytes);
      const x = spawnSync("tar", ["-xzf", file, "-C", tmp], { encoding: "utf8" });
      expect(x.status, x.stderr).toBe(0);
      for (const e of entries.filter((entry) => entry.type === "0")) expect(readFileSync(path.join(tmp, e.path), "utf8")).toBe(e.content);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("carries exactly what compileGraph + assembleWorkspace produce for the same graph", () => {
    const { ws } = referenceWorkspace();
    for (const f of ws.files) expect(byPath.get(`${dir}/${f.path}`)!.content, f.path).toBe(f.content);
    expect(byPath.get(`${dir}/.terraform.lock.hcl`)!.content).toBe(ws.lockfile);
    const meta = JSON.parse(byPath.get(`${dir}/zenith-workspace.json`)!.content);
    expect(meta.configDigest).toBe(ws.configDigest);
    expect(meta.lockDigest).toBe(ws.lockDigest);
    expect(meta.addressMap).toEqual(ws.addressMap);
    expect(meta.source).toEqual({ kind: "revision", revisionId: "rev-7", number: 7 });
    expect(archive.configDigest).toBe(ws.configDigest);
  });

  it("matches the deploy worker's buildWorkspace except for the state backend", () => {
    const { graph, product } = referenceWorkspace();
    const op = new FakeOps(new FakeEvents()).seed({ environmentId: graph.environmentId });
    const ec: ExecContext = { op, workspaceId: product.workspace.id, environmentId: graph.environmentId, scope: scopeOf(op), product: { ...new FakeProduct().base, ...product } };
    const worker = buildWorkspace({ ec, graph, connection: providerConnection(), drivers: platformDriverLookup,
      overrides: { backend: () => ({ backend: { kind: "local", path: "terraform.tfstate" } }) } });
    for (const f of ["providers.tf.json", "versions.tf.json", "backend.tf.json"]) {
      expect(byPath.get(`${dir}/${f}`)!.content, f).toBe(worker.ws.files.find((x) => x.path === f)!.content);
    }
    expect(byPath.get(`${dir}/.terraform.lock.hcl`)!.content).toBe(worker.ws.lockfile);
    expect(JSON.parse(byPath.get(`${dir}/zenith-workspace.json`)!.content).addressMap).toEqual(worker.ws.addressMap);
    // The only main.tf.json difference a verified connection makes: IAM permission-boundary ARNs name the saved account
    // literally there, and resolve from the caller's own account/partition data sources here.
    const ours = byPath.get(`${dir}/main.tf.json`)!.content;
    const theirs = worker.ws.files.find((x) => x.path === "main.tf.json")!.content;
    const boundary = /"permissions_boundary": "arn:[^"]*:policy\/(Zenith[A-Za-z]*Boundary)"/g;
    expect(ours).not.toBe(theirs);
    expect(ours.replace(boundary, '"permissions_boundary": "$1"')).toBe(theirs.replace(boundary, '"permissions_boundary": "$1"'));
  });

  it("README explains the workspace, run steps, state, secrets and what Zenith will not do; no secret values anywhere", () => {
    const readme = byPath.get(`${dir}/README.md`)!.content;
    expect(readme).toContain("exact OpenTofu workspace Zenith would apply");
    expect(readme).toContain("revision **7**");
    expect(readme).toContain("aws / `us-east-1`");
    expect(readme).toContain(AT.toISOString());
    expect(readme).toContain("$212.40/month");
    expect(readme).toMatch(/OpenTofu \*\*1\.8 or newer\*\*/);
    for (const step of ["tofu init", "tofu plan -out=plan.tfplan", "tofu apply plan.tfplan", "tofu plan -destroy"]) expect(readme).toContain(step);
    expect(readme).toContain("## State — read this");
    expect(readme).toContain("No secret values are included");
    expect(readme).toContain("## What Zenith will NOT do in manual mode");
    expect(readme).toContain("ZenithAppBoundary");
    for (const e of entries) expect(e.content).not.toContain(SECRET_CANARY);
  });

  it("labels a working copy as such", () => {
    const working = parseTarGz(buildManualArchive(input({ source: { kind: "working" } })).bytes);
    expect(working.find((e) => e.path.endsWith("README.md"))!.content).toContain("**working copy**");
    expect(JSON.parse(working.find((e) => e.path.endsWith("zenith-workspace.json"))!.content).source).toEqual({ kind: "working" });
  });

  it("is deterministic for the same input", () => {
    expect(buildManualArchive(input()).bytes.equals(archive.bytes)).toBe(true);
  });
});

describe("target resolution and refusals", () => {
  it("uses the environment's target, else the connection; sandbox stands in for AWS with a valid region", () => {
    expect(resolveManualTarget(environment(), { provider: "sandbox" })).toMatchObject({ provider: "aws", region: REGION });
    expect(resolveManualTarget(environment({ target: undefined, region: "eu-west-1" }), { provider: "aws" })).toMatchObject({ provider: "aws", region: "eu-west-1" });
    const standIn = resolveManualTarget(environment({ target: undefined }), { provider: "sandbox", region: "local-1" });
    expect(standIn).toMatchObject({ provider: "aws", region: "us-east-1" });
    expect(standIn.reason).toMatch(/sandbox/);
    const readme = parseTarGz(buildManualArchive(input({ environment: environment({ target: undefined }) })).bytes).find((e) => e.path.endsWith("README.md"))!.content;
    expect(readme).toMatch(/sandbox connection, which has no real cloud/);
  });

  it("refuses providers Zenith does not apply through OpenTofu, with a fix", () => {
    for (const provider of ["kubernetes", "zenith", "digitalocean"]) {
      let error: unknown;
      try { compileManualWorkspace(input({ environment: environment({ target: { provider, region: "r-1", selectedAt: AT.toISOString() } }) })); } catch (e) { error = e; }
      expect(error).toBeInstanceOf(ManualExportError);
      expect((error as ManualExportError).message).toContain(provider);
      expect((error as ManualExportError).fix).toMatch(/aws, gcp, azure, oci/);
    }
    expect(() => compileManualWorkspace(input({ environment: environment({ target: undefined }), connection: undefined }))).toThrow(ManualExportError);
  });

  it("refuses what Zenith itself would refuse to apply (blueprint sources on a real cloud)", () => {
    const manifest = { version: 1, services: [{ id: "web", name: "web", kind: "web", source: { type: "blueprint", blueprint: "web" }, size: "small", replicas: 1, port: 3000, env: [], ownership: "managed" }], resources: [], routes: [], bindings: [] };
    expect(() => compileManualWorkspace(input({ manifest }))).toThrow(/blueprint source "web"/);
  });
});

describe("tar writer path safety", () => {
  it.each(["/etc/passwd", "../x", "a/../b", "a//b", "a\\b", "./a", "a/\u0001", ""])("refuses %j", (p) => {
    expect(() => tarBytes([{ path: p, content: "x" }], 0)).toThrow(TarPathError);
  });
  it("refuses duplicates and splits long paths into the ustar prefix", () => {
    expect(() => tarBytes([{ path: "a", content: "1" }, { path: "a", content: "2" }], 0)).toThrow(TarPathError);
    const long = `${"d".repeat(120)}/${"f".repeat(90)}`;
    const back = parseTarGz(gzipSync(tarBytes([{ path: long, content: "ok" }], 0)));
    expect(back[0].path).toBe(long);
    expect(back[0].content).toBe("ok");
  });
});
