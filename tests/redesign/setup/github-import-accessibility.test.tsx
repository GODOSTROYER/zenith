import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ChooseStep } from "@/app/(product)/p/[slug]/setup/github/choose-step";
import { setupGithubModel } from "@/lib/view/setup-github";
import { importInspectionResponse } from "@/lib/sources/github/import-inspection";
import { emptyManifest } from "@/lib/domain/types";
import type { SourceInspection } from "@/lib/sources/github/inspect";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { push, run } = vi.hoisted(() => ({ push: vi.fn(), run: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }), usePathname: () => "/p/portfolio/setup/github",
  useSearchParams: () => new URLSearchParams("step=choose"),
}));
vi.mock("@/components/shell/project-context", () => {
  const scoped = { project: { id: "project", slug: "portfolio", workspaceId: "ws" }, selectedEnvId: "preview" };
  return { useProjectData: () => scoped, useProjectDataOptional: () => scoped };
});
vi.mock("@/components/screens/use-run-action", () => ({ useRunAction: () => ({ run }) }));

const sha = "a".repeat(40);
const binding = { bindingId: "binding", repositoryId: 7, owner: "acme", repo: "web", version: 1, state: "connected" as const };
const model = setupGithubModel({ role: "admin", authConfigured: true, binding: { status: "ready", appConfigured: true, bindings: [binding] }, requestedStep: "choose" });
const ok = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
const candidate = { root: "", strategy: "dockerfile", dockerfile: "Dockerfile", confidence: "high", needsDockerfile: false, note: "" } as const;
const sourceFixture: SourceInspection = {
  ...binding, viaBinding: true, bindingVersion: 1, commitSha: sha, candidates: [candidate], selected: candidate,
  execution: "static_only", monorepo: false, truncated: false, unknowns: [],
  buildSource: { repo: "acme/web", ref: sha, dockerfile: "Dockerfile", contextDir: "", contextDigest: "b".repeat(64) },
  plan: {root: "", multiApp: false, needsAppChoice: false, apps: [], services: [{name:"web",kind:"web",root:"",port:8080,healthPath:"/health",confidence:"high"}],
    envVars: [], migrations: [], builds: [], datastores: [], risks: [], unknowns: []},
};
// Prepare realistic server responses before mounting; this test controls *when*
 // the inspected branch settles, not the operating system's digest scheduling.
const proofs = new Map<string, Awaited<ReturnType<typeof importInspectionResponse>>>();
beforeAll(async () => {
  for (const branch of ["main","develop"]) {
    proofs.set(branch, await importInspectionResponse(sourceFixture, {projectId:"project",branch,manifest:emptyManifest()}));
  }
});
const inspected = (branch:string) => {
  const proof=proofs.get(branch); if (!proof) throw Error("Unexpected test branch: "+branch);
  return proof;
};
const branchResponse = () => ok({ branches: ["main", "develop"].map(name => ({ name, protected: false, commitSha: sha })), defaultBranch: "main", nextCursor: null });

let root: Root | undefined;
let host: HTMLDivElement | undefined;
async function mount() {
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
  await act(async () => { root!.render(<ChooseStep model={model} back="/p/portfolio" onCancel={() => {}}
    addRepositoryHref="/p/portfolio/setup/github" reviewHref="/p/portfolio/setup/review"/>); });
  return host;
}
afterEach(() => { if (root) act(() => root!.unmount()); host?.remove(); root = undefined; host = undefined; push.mockReset(); run.mockReset(); vi.unstubAllGlobals(); });
function button(el: HTMLElement, re: RegExp) {
  const found = [...el.querySelectorAll<HTMLButtonElement>("button")].find(b => re.test(b.textContent?.trim() ?? ""));
  expect(found, `expected a button matching ${re}`).toBeTruthy(); return found!;
}
function describedBy(el: Element) {
  return (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean).map(id => document.getElementById(id)).filter((n): n is HTMLElement => !!n);
}
async function key(control: HTMLElement, name: string) {
  await act(async () => { control.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
}

describe("first import accessible interaction", () => {
  it("explains the disabled action without hover and lets a user recover an empty branch list without any write", async () => {
    let reads = 0;
    vi.stubGlobal("fetch", vi.fn(async (raw: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method ?? "GET").toBe("GET");
      const u = new URL(String(raw), "http://localhost");
      if (u.pathname.endsWith("/project-source")) return ok({ source: null, version: 0 });
      if (u.pathname.endsWith("/branches")) return ++reads === 1 ? ok({ branches: [], nextCursor: null }) : branchResponse();
      if (u.pathname.endsWith("/inspect")) return ok(inspected(u.searchParams.get("ref") ?? "main"));
      throw Error("Unexpected fixture request: " + u.pathname);
    }));
    const el = await mount();
    const primary = button(el, /add (?:service )?to draft/i);
    expect(primary.disabled).toBe(true);
    const readable = describedBy(primary).filter(n => !n.closest('[hidden],[aria-hidden="true"],.sr-only'));
    const reason = readable.map(n => n.textContent).join(" ");
    expect(reason).toMatch(/branch/i);
    expect(reason).toMatch(/commit/i);
    expect(reason).toMatch(/another repository|different repository/i);
    const retry = button(el, /(?:refresh|retry|reload).*branch/i);
    expect(retry.disabled).toBe(false);
    retry.focus(); expect(document.activeElement).toBe(retry);
    await act(async () => { retry.click(); });
    expect(reads).toBeGreaterThan(1);
    expect(button(el, /add (?:service )?to draft/i).disabled).toBe(false);
    expect(run).not.toHaveBeenCalled(); expect(push).not.toHaveBeenCalled();
  });

  it("opens, previews and explicitly selects a branch with the keyboard; async check announces completion without taking focus", async () => {
    let release: (() => void) | undefined;
    const refs: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (raw: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method ?? "GET").toBe("GET");
      const u = new URL(String(raw), "http://localhost");
      if (u.pathname.endsWith("/project-source")) return ok({ source: null, version: 0 });
      if (u.pathname.endsWith("/branches")) return branchResponse();
      if (u.pathname.endsWith("/inspect")) {
        const ref = u.searchParams.get("ref")!; refs.push(ref);
        if (ref === "develop") await new Promise<void>(done => { release = done; });
        return ok(inspected(u.searchParams.get("ref") ?? "main"));
      }
      throw Error("Unexpected fixture request: " + u.pathname);
    }));
    const el = await mount();
    const select = [...el.querySelectorAll<HTMLButtonElement>('[role="combobox"]')].find(b =>
      document.getElementById(b.getAttribute("aria-labelledby") ?? "")?.textContent === "Branch");
    expect(select).toBeTruthy(); select!.focus();
    expect(document.activeElement).toBe(select);
    await key(select!, "Enter"); expect(select!.getAttribute("aria-expanded")).toBe("true");
    await key(select!, "End"); await key(select!, "Escape");
    expect(select!.getAttribute("aria-expanded")).toBe("false"); expect(refs).toEqual(["main"]);
    await key(select!, "Enter"); await key(select!, "End"); await key(select!, "Enter");
    expect(refs).toEqual(["main", "develop"]); expect(typeof release).toBe("function");
    expect(button(el, /add (?:service )?to draft/i).disabled).toBe(true);
    const statusNodes = [...el.querySelectorAll<HTMLElement>('[aria-live="polite"], [role="status"]')];
    expect(statusNodes).toHaveLength(1);
    expect(statusNodes[0].getAttribute("aria-atomic")).toBe("true");
    expect(statusNodes[0].textContent).toMatch(/inspect|check/i);
    await act(async () => { release!(); });
    // A mounted, scoped live region must change through success. No refocus of results.
    expect(statusNodes.some(n => n.isConnected && /(?:inspect|check|dockerfile).*?(?:done|complete|detected|ready)|(?:done|complete|ready).*?(?:inspect|check|dockerfile)/i.test(n.textContent ?? ""))).toBe(true);
    expect(document.activeElement).toBe(select);
    expect(button(el, /add (?:service )?to draft/i).disabled).toBe(false);
    expect(run).not.toHaveBeenCalled(); expect(push).not.toHaveBeenCalled();
  });
});

// A workspace refresh can revoke the selected repository while the previous HTTP
// write is already in flight. A sent attach may finish; it never authorizes the
// next, independent service stage after this screen observes the lost grant.
it("keeps the repository picker usable and does not start the next write after selected access changes", async () => {
  let finishAttach: (() => void) | undefined;
  const writes: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (raw: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(raw), "http://localhost");
    if (u.pathname.endsWith("/branches")) return branchResponse();
    if (u.pathname.endsWith("/inspect")) return ok(inspected(u.searchParams.get("ref") ?? "main"));
    if (u.pathname.endsWith("/project-source") && init?.method === "POST") {
      writes.push(u.pathname);
      const body = JSON.parse(String(init.body));
      await new Promise<void>(done => { finishAttach = done; });
      return ok({ version: 1, source: { ...body, version: 1, repository: "acme/web" } });
    }
    if (u.pathname.endsWith("/project-source")) return ok({ source: null, version: 0 });
    throw Error("Unexpected fixture request: " + u.pathname);
  }));
  run.mockResolvedValue({ ok: true });
  const el = await mount();
  const action = button(el, /^Add to draft$/i);
  expect(action.disabled).toBe(false);
  await act(async () => { action.click(); });
  expect(finishAttach).toBeTypeOf("function");

  const refreshed = setupGithubModel({ role: "admin", authConfigured: true, requestedStep: "choose",
    binding: { status: "ready", appConfigured: true, bindings: [
      { ...binding, state: "revoked", version: 2 },
      { ...binding, bindingId: "alternate", repo: "docs", repositoryId: 8 },
    ] } });
  await act(async () => { root!.render(<ChooseStep model={refreshed} back="/p/portfolio" onCancel={() => {}}
    addRepositoryHref="/p/portfolio/setup/github" reviewHref="/p/portfolio/setup/review"/>); });
  expect(el.textContent).toMatch(/Access to acme\/web is no longer available/i);
  expect(action.disabled).toBe(true);
  const picker = [...el.querySelectorAll<HTMLButtonElement>('[role="combobox"]')].find(
    p => document.getElementById(p.getAttribute("aria-labelledby") ?? "")?.textContent === "Repository",
  );
  expect(picker?.disabled).toBe(false);
  await act(async () => { finishAttach!(); });
  expect(writes).toHaveLength(1);
  expect(run).not.toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
});
