/** The canary fixture as a real Node process on loopback, read the way the evidence collector reads it. No Docker or cloud. */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp, readRevision } from "../../fixtures/canary-app/server.mjs";
import { servedRevision } from "../../scripts/ops/beta-canary-collect.mjs";

const dirs: string[] = [];
const copy = (revision: string) => { const dir = mkdtempSync(path.join(tmpdir(), "canary-app-")); dirs.push(dir); cpSync("fixtures/canary-app", dir, { recursive: true }); writeFileSync(path.join(dir, "REVISION"), revision); return dir; };
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

async function serve<T>(revision: string, read: (base: string) => Promise<T>): Promise<T> {
  const server = createApp(revision); server.listen(0, "127.0.0.1"); await once(server, "listening");
  try { return await read(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); } finally { server.close(); server.closeAllConnections(); }
}

describe("the canary app", () => {
  it("states one revision, in the header and the page, that the collector accepts", async () => {
    await serve("canary-candidate-1", async (base) => {
      const res = await fetch(`${base}/`), body = await res.text();
      const header = res.headers.get("x-zenith-canary-revision")!;
      expect([res.status, header]).toEqual([200, "canary-candidate-1"]);
      expect(servedRevision({ header, body })).toBe("canary-candidate-1");
      expect(servedRevision({ header: undefined, body })).toBe("canary-candidate-1");
      expect(await (await fetch(`${base}/health`)).json()).toEqual({ status: "ok" });
      expect((await fetch(`${base}/other`)).status).toBe(404);
      expect((await fetch(`${base}/`, { method: "POST" })).status).toBe(405);
    });
  });
  it("starts from its own folder with the committed baseline label", async () => {
    expect(readRevision()).toBe("canary-baseline");
    const child = spawn(process.execPath, ["server.mjs"], { cwd: copy("canary-baseline"), env: { PATH: process.env.PATH, PORT: "0", HOST: "127.0.0.1" } as unknown as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "inherit"] });
    const [line] = await once(child.stdout, "data") as [Buffer];
    expect(JSON.parse(line.toString("utf8"))).toMatchObject({ event: "listening", revision: "canary-baseline" });
    child.kill("SIGTERM");
    expect((await once(child, "exit"))[0]).toBe(0);
  });
  it.each(["", "two words", "<script>", "a".repeat(97)])("does not start with the label %j", async (revision) => {
    const child = spawn(process.execPath, ["server.mjs"], { cwd: copy(revision), stdio: "ignore" });
    expect((await once(child, "exit"))[0]).toBe(1);
  });
  it("copies every file it needs into the image, and runs as a normal user", () => {
    const dockerfile = readFileSync("fixtures/canary-app/Dockerfile", "utf8");
    expect(dockerfile).toContain("COPY --chown=node:node package.json server.mjs REVISION ./");
    expect(dockerfile).toMatch(/^FROM node:22-alpine@sha256:[a-f0-9]{64}$/m);
    expect(dockerfile).toMatch(/^USER node$/m);
  });
});
