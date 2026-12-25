import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error The recorder is a plain Node script without type declarations.
import { STEPS, judge, parse, privateFile, record } from "../../scripts/acceptance/github-app-acceptance.mjs";

/** The recorder against a scripted Zenith. This proves the recorder's judgement, not a live GitHub App. */
const COMMIT = "a".repeat(40), SECRET = "session-value-that-must-not-leak", OTHER = "other-session-value-not-to-leak";
let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), "github-acceptance-")); writeFileSync(path.join(dir, "a"), `sb=${SECRET}\n`, { mode: 0o600 }); writeFileSync(path.join(dir, "b"), `sb=${OTHER}`, { mode: 0o600 }); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const options = () => ({ origin: "https://zenith.example.com", workspace: "ws1", project: "p1", "other-workspace": "ws2", cookies: path.join(dir, "a"), "other-cookies": path.join(dir, "b"), receipt: path.join(dir, "receipt.json") });
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

function zenith(over: { leak?: boolean; unconfirmed?: boolean; echo?: boolean } = {}) {
  let step = "";
  const at = (id: string) => STEPS.findIndex((s: { id: string }) => s.id === step) >= STEPS.findIndex((s: { id: string }) => s.id === id);
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    const u = new URL(url), headers = new Headers(init.headers), route = u.pathname.split("/github/")[1];
    expect(init.method ?? "GET").toBe("GET"); expect(u.origin).toBe("https://zenith.example.com");
    if (headers.get("x-zenith-workspace") === "ws2") {
      expect(headers.get("cookie")).toBe(`sb=${OTHER}`);
      return route === "binding" ? json({ appConfigured: true, bindings: [] }) : over.leak && route === "branches" ? json({ branches: [] }) : json({}, 404);
    }
    expect(headers.get("cookie")).toBe(`sb=${SECRET}`);
    const revoked = at("revoked");
    if (route === "binding") return json({ appConfigured: true, bindings: at("connected") ? [{ bindingId: "binding-1", owner: "acme", repo: "private-name", state: revoked ? "revoked" : "connected", ...(revoked ? { revokedReason: over.echo ? SECRET : "repositories_removed" } : {}) }] : [] });
    if (route === "project-source") return json({ version: 1, source: at("imported") ? { ref: "main" } : null });
    return json({ services: at("imported") ? [{ serviceId: "svc", commitSha: COMMIT, dockerfile: "apps/web/Dockerfile", status: "inspected", questions: [{ text: "SECRET_NAME" }], ...(at("confirmed") && !over.unconfirmed ? { acknowledged: { actorId: "x" } } : {}), access: { state: revoked ? "revoked" : "connected" } }] : [] });
  });
  return { fetchImpl, ready: async (s: { id: string }) => { step = s.id; } };
}

describe("GitHub App acceptance recorder", () => {
  it("records every checkpoint without a session value, repository name or variable name", async () => {
    const receipt = await record(options(), zenith());
    expect(receipt.result).toBe("passed"); expect(receipt.notRun).toEqual([]);
    const text = readFileSync(options().receipt, "utf8");
    for (const hidden of [SECRET, OTHER, "private-name", "acme", "SECRET_NAME", "zenith.example.com", "apps/web"]) expect(text).not.toContain(hidden);
    expect(text).toContain(COMMIT);
  });
  it("stops at the first failed checkpoint and names what did not run", async () => {
    const receipt = await record(options(), zenith({ unconfirmed: true }));
    expect(receipt).toMatchObject({ result: "failed", notRun: ["denied", "revoked"] });
  });
  it("fails when the second workspace is answered, and treats an outage as unproven", async () => {
    const receipt = await record(options(), zenith({ leak: true }));
    expect(receipt.steps.at(-1)).toMatchObject({ id: "denied", result: "failed" });
    expect(judge("denied", { ownListStatus: 200, seesConnection: false, statuses: { branches: 503 } })).toBe(false);
  });
  it("refuses to write a receipt holding a session value", async () => {
    await expect(record(options(), zenith({ echo: true }))).rejects.toThrow("session value");
    expect(existsSync(options().receipt)).toBe(false);
  });
  it.runIf(process.platform !== "win32")("refuses readable cookie files, plain http and one workspace used twice", () => {
    writeFileSync(path.join(dir, "open"), "sb=x", { mode: 0o644 });
    expect(() => privateFile(path.join(dir, "open"))).toThrow("only you can read");
    const args = (o: object) => Object.entries(o).flatMap(([k, v]) => [`--${k}`, String(v)]);
    expect(() => parse(args({ ...options(), origin: "http://zenith.example.com" }))).toThrow("https");
    expect(() => parse(args({ ...options(), "other-workspace": "ws1" }))).toThrow("different");
    expect(parse(args(options()))).toMatchObject({ workspace: "ws1" });
  });
});
