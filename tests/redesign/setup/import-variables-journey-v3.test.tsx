import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page from "@/app/(focused-import)/p/[slug]/setup/github/page";

const { push, stage } = vi.hoisted(() => ({ push: vi.fn(), stage: vi.fn() }));
const router = { push };
const scope = { project: { id: "p", slug: "portfolio", workspaceId: "w", name: "Portfolio" }, environmentIds: ["production","preview"], role: "admin", authConfigured: true };
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductPageAccess: async () => undefined }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/p/portfolio/setup/github", useSearchParams: () => new URLSearchParams("step=choose&env=preview") }));
vi.mock("@/components/screens/use-run-action", () => ({ useRunAction: () => ({ run: stage }) }));

const sha = "a".repeat(40), serviceId = "git-" + "1".repeat(32);
const secret = { name: "DATABASE_URL", classification: "secret", status: "Not staged" };
const unknown = { name: "EDGE_MODE", classification: "config", status: "Not checked" };
const attention = { name: "API_TOKEN", classification: "secret", status: "Conflicting sources" };
const configured = { name: "LOG_LEVEL", classification: "config", status: "Value staged" };
const rows = [configured, secret, unknown, attention];
type Projection = { state: "ready" | "unavailable"; serviceId?: string; rows: typeof rows };
const plan = {
  multiApp: false, needsAppChoice: false, apps: [], builds: [], datastores: [], services: [{ name: "web", kind: "web", root: "", port: 8080, confidence: "high" }],
  envVars: rows.map(({ name, classification }) => ({ name, classification, roots: [""] })), migrations: [], risks: [], unknowns: [],
};
let dispose: (() => void) | undefined;
async function openEnvironmentVariables(projection?: Projection) {
  const read = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(init?.method ?? "GET").toBe("GET");
    const url = new URL(String(input), "http://localhost"), path = url.pathname;
    if (path.startsWith("/api/platform/")) expect(new Headers(init?.headers).get("x-zenith-workspace")).toBe("w");
    if (path.endsWith("/inspect")) {
      expect(url.searchParams.get("importProject")).toBe("p");
      expect(url.searchParams.get("importBranch")).toBe("main");
      expect(url.searchParams.get("root")).toBe("");
      expect(url.searchParams.get("accessKind")).toBe("installed");
    }
    const reply = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
    if (path === "/api/projects/portfolio/github-import-scope") return reply(scope);
    if (path.endsWith("/binding")) return reply({ appConfigured: true, nextCursor: null, bindings: [{ bindingId: "b", repositoryId: 7, owner: "acme", repo: "web", version: 1, state: "connected" }] });
    if (path.endsWith("/branches")) return reply({ defaultBranch: "main", nextCursor: null, branches: [{ name: "main", commitSha: sha }] });
    if (path.endsWith("/project-source")) return reply({ source: null, version: 0 });
    if (path.endsWith("/inspect")) return reply({ owner: "acme", repo: "web", viaBinding: true, repositoryId: 7, bindingId: "b", bindingVersion: 1,
      commitSha: sha, monorepo: false, truncated: false, unknowns: [], candidates: [{ root: "", strategy: "dockerfile", dockerfile: "Dockerfile", confidence: "high", note: "" }],
      plan, importConfiguration: projection, buildSource: { repo: "acme/web", ref: sha, dockerfile: "Dockerfile", contextDir: "", contextDigest: "b".repeat(64) } });
    throw Error("Unexpected fixture read: " + path);
  });
  vi.stubGlobal("fetch", read);
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const page = await Page({params: Promise.resolve({slug:"portfolio"})});
  await act(async () => { root.render(page); });
  await vi.waitFor(() => expect(host.textContent).toMatch(/environment variables/i));
  dispose = () => { act(() => root.unmount()); host.remove(); };
  const summary = [...host.querySelectorAll("summary")].find(node => /environment variables/i.test(node.textContent ?? ""));
  expect(summary, "Environment variables disclosure").toBeTruthy();
  const panel = summary!.closest("details")!;
  expect(panel.open).toBe(false);
  const preReads = read.mock.calls.length;
  await act(async () => { summary!.click(); });
  expect(panel.open).toBe(true);
  expect(read.mock.calls.length).toBe(preReads);
  expect(stage).not.toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
  expect(panel.querySelector('textarea,input:not([type="hidden"])')).toBeNull();
  const header = summary!.textContent ?? "";
  const name = summary!.getAttribute("aria-label") ?? header;
  const words = (text: string) => text.replace(/[^a-z0-9]/gi, "").toLowerCase();
  expect(words(name)).toBe(words(header));
  return { panel, header };
}
afterEach(() => { dispose?.(); dispose = undefined; vi.unstubAllGlobals(); push.mockReset(); stage.mockReset(); });

describe("read-only import to configuration handoff", () => {
  it("explains what to do after staging without a link to a nonexistent service", async () => {
    const { panel, header } = await openEnvironmentVariables({state: "ready", rows: [secret]});
    expect(header).toMatch(/1 not staged/i);
    expect(header).not.toMatch(/missing|required/i);
    expect(panel.textContent).toContain("DATABASE_URL");
    expect(panel.textContent).toMatch(/add.*draft|stag(?:e|ing).*service/i);
    expect(panel.textContent).toMatch(/secret reference|variables.*secrets/i);
    expect(panel.querySelector('a[href*="tab=variables"]')).toBeNull();
  });

  it("shows attention and unchecked states, and preserves both service and environment in the repair link", async () => {
    const {panel, header} = await openEnvironmentVariables({state: "ready", serviceId, rows});
    expect(header).toMatch(/attention|conflict/i);
    expect(header).toMatch(/not checked|unchecked/i);
    expect(panel.textContent).toMatch(/conflict/i);
    expect(panel.textContent).toMatch(/not checked|unchecked/i);
    for (const row of rows) {
      const key = [...panel.querySelectorAll("code")].find(c => c.textContent === row.name);
      const group = key?.closest("li,[role=listitem],tr,dl") ?? key?.parentElement?.parentElement;
      expect(group?.textContent, row.name + " should be paired with its draft state").toContain(row.status);
      // An entire list/disclosure is not an acceptable "group" for one variable.
      expect([...group!.querySelectorAll("code")].filter(c => rows.some(r => r.name === c.textContent))).toHaveLength(1);
    }
    const link = panel.querySelector<HTMLAnchorElement>('a[href*="tab=variables"]');
    expect(link).toBeTruthy();
    const href = new URL(link!.href);
    expect(href.pathname).toBe("/p/portfolio");
    expect(href.searchParams.get("panel")).toBe("service");
    expect(href.searchParams.get("service")).toBe(serviceId);
    expect(href.searchParams.get("env")).toBe("preview");
    expect(href.href).not.toMatch(/DATABASE_URL|API_TOKEN|LOG_LEVEL|EDGE_MODE/i);
  });

  it("an unavailable or older source response cannot be silently treated as missing draft variables", async () => {
    const { panel, header } = await openEnvironmentVariables();
    expect(header).toMatch(/not checked|unavailable|unchecked/i);
    expect(header).not.toMatch(/not staged|missing|required/i);
    expect(panel.querySelector('a[href*="tab=variables"]')).toBeNull();
  });
});
