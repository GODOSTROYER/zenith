/** GitHub App configuration states on the source panel. HTTP replies are test fakes; no live GitHub App is claimed. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { SourcePanel, githubAppNotConfigured } from "@/app/(product)/platform/source/source-panel";
import { ApiError } from "@/lib/client/api";
import { button, click, flush, mount, text, type } from "../screens/platform/render";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const fetchMock = vi.fn<typeof fetch>();
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const requests = () => fetchMock.mock.calls.map(([url, init]) => ({ url: String(url), method: init?.method ?? "GET" }));
async function settle() { await flush(); await flush(); }
const connect = (el: HTMLElement) => button(el, "Connect GitHub repositories");
const installByName = (el: HTMLElement) => button(el, "Install and connect repository");
const NOT_CONFIGURED = "GitHub App not configured";

beforeEach(() => { fetchMock.mockReset(); router.refresh.mockReset(); vi.stubGlobal("fetch", fetchMock); });

describe("GitHub App configuration states", () => {
  it("is loading, not 'not configured', until the first read answers, with both connect buttons disabled", async () => {
    let answer!: (response: Response) => void;
    fetchMock.mockImplementation(async url => String(url).includes("/github/binding") ? new Promise<Response>(resolve => { answer = resolve; }) : reply({ bindings: [] }));
    const el = mount(<SourcePanel workspaceId="ws_one" viewerRole="admin" />); await settle();
    expect(text(el)).toContain("Checking GitHub App configuration");
    expect(text(el)).not.toMatch(/No (?:private )?repositories connected/i);
    expect(text(el)).not.toContain(NOT_CONFIGURED);
    expect(connect(el).disabled).toBe(true);
    type(el.querySelector<HTMLInputElement>('input[maxlength="140"]')!, "acme/web");
    expect(installByName(el).disabled).toBe(true);
    answer(reply({ appConfigured: true, bindings: [] })); await settle();
    expect(text(el)).not.toContain("Checking GitHub App configuration");
    expect(text(el)).toContain("No repositories connected yet.");
    expect(connect(el).disabled).toBe(false);
  });

  it("enables connection once the server reports a configured App", async () => {
    fetchMock.mockImplementation(async () => reply({ appConfigured: true, bindings: [] }));
    const el = mount(<SourcePanel workspaceId="ws_one" viewerRole="admin" />); await settle();
    expect(text(el)).not.toContain(NOT_CONFIGURED);
    expect(connect(el).disabled).toBe(false);
    type(el.querySelector<HTMLInputElement>('input[maxlength="140"]')!, "acme/web");
    expect(installByName(el).disabled).toBe(false);
  });

  it("shows the operator callout and keeps connection disabled when the App is not configured", async () => {
    fetchMock.mockImplementation(async () => reply({ appConfigured: false, bindings: [] }));
    const el = mount(<SourcePanel workspaceId="ws_one" viewerRole="admin" />); await settle();
    expect(text(el)).toContain(NOT_CONFIGURED);
    expect(text(el)).toContain("docs/platform/operations/GITHUB-APP-SETUP.md");
    for (const name of ["ZENITH_GITHUB_APP_ID", "ZENITH_GITHUB_APP_PRIVATE_KEY_FILE", "ZENITH_GITHUB_APP_CLIENT_ID", "ZENITH_GITHUB_APP_CLIENT_SECRET_FILE", "ZENITH_PLATFORM_ORIGIN"]) expect(text(el)).toContain(name);
    expect(connect(el).disabled).toBe(true);
    type(el.querySelector<HTMLInputElement>('input[maxlength="140"]')!, "acme/web");
    expect(installByName(el).disabled).toBe(true);
    click(connect(el)); await settle();
    expect(requests().filter(row => row.method === "POST")).toHaveLength(0);
    // The public-repository inspection path stays usable.
    expect(button(el, "Inspect repository")).toBeDefined();
  });

  it("shows the same callout instead of a generic outage when a connect attempt answers 503 not configured", async () => {
    fetchMock.mockImplementation(async (_url, init) => init?.method === "POST"
      ? reply({ error: { message: "The GitHub App is not configured on this Zenith server." } }, 503)
      : reply({ appConfigured: true, bindings: [] }));
    const el = mount(<SourcePanel workspaceId="ws_one" viewerRole="admin" />); await settle();
    click(connect(el)); await settle();
    expect(text(el)).toContain(NOT_CONFIGURED);
    expect(text(el)).not.toContain("temporarily unavailable");
    expect(connect(el).disabled).toBe(true);
  });

  it("keeps a real outage distinct from an unconfigured App", async () => {
    fetchMock.mockImplementation(async () => reply({ error: { message: "GitHub source access could not be confirmed." } }, 503));
    const el = mount(<SourcePanel workspaceId="ws_one" viewerRole="admin" />); await settle();
    expect(text(el)).not.toContain(NOT_CONFIGURED);
    expect(text(el)).toContain("temporarily unavailable");
    expect(text(el)).not.toMatch(/No (?:private )?repositories connected/i);
    expect(connect(el).disabled).toBe(true);
    expect(githubAppNotConfigured(new ApiError("GitHub App not configured.", 503))).toBe(true);
    expect(githubAppNotConfigured(new ApiError("GitHub App not configured.", 400))).toBe(false);
  });
});

const oldRepo = { repositoryId: 42, owner: "acme", repo: "archive", private: true, defaultBranch: "main" };
const newRepo = { ...oldRepo, repositoryId: 43, repo: "new-app" };
const discovered = (repositories = [oldRepo], nextCursor: string | null = null) => reply({ repositories, nextCursor, expiresAt: "2030-01-01T00:00:00Z" });

describe("GitHub installation repository discovery", () => {
  it("never offers a result from the previous search under a new query that failed; a retry finds the new repository", async () => {
    let resolveSearch!: (response: Response) => void;
    let attempts = 0;
    fetchMock.mockImplementation(async (url) => {
      const parsed = new URL(String(url), "https://zenith.test");
      if (parsed.pathname.endsWith("/binding")) return reply({ bindings: [], appConfigured: true });
      if (parsed.searchParams.get("q") === "new-app") {
        attempts++;
        if (attempts === 1) return new Promise(resolve => { resolveSearch = resolve; });
        return discovered([newRepo]);
      }
      return discovered();
    });
    const el = mount(<SourcePanel workspaceId="one" viewerRole="admin" discoverySession="session-test" />); await settle();
    const search = el.querySelector('[aria-label="Choose an authorized repository"] form')!;
    expect(button(el, "Connect acme/archive").disabled).toBe(false);
    type(search.querySelector("input")!, "new-app");
    const submit = () => act(() => { search.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    submit(); await settle();
    expect(el.querySelector('[aria-label="Connect acme/archive"]')).toBeNull();
    resolveSearch(reply({ error: { message: "upstream unavailable" } }, 503)); await settle();
    expect(text(el)).toContain("temporarily unavailable");
    expect(el.querySelector('[aria-label="Connect acme/archive"]')).toBeNull();
    submit(); await settle();
    expect(button(el, "Connect acme/new-app").disabled).toBe(false);
    expect(requests().filter(row => row.method === "POST")).toHaveLength(0);
  });

  it.each([403, 410, 503])("keeps the last page only for a retryable discovery paging error (%s)", async status => {
    fetchMock.mockImplementation(async url => {
      const parsed = new URL(String(url), "https://zenith.test");
      if (parsed.pathname.endsWith("/binding")) return reply({ bindings: [], appConfigured: true });
      if (parsed.searchParams.has("cursor")) return reply({ error: { message: "failed page" } }, status);
      return discovered([oldRepo], "50");
    });
    const el = mount(<SourcePanel workspaceId="one" viewerRole="admin" discoverySession="session-test" />); await settle();
    click(button(el, "Next repositories")); await settle();
    expect(Boolean(el.querySelector('[aria-label="Connect acme/archive"]'))).toBe(status === 503);
    expect(text(el).includes("Next repositories")).toBe(status === 503);
    if (status === 410) expect(text(el)).toContain("This selection session expired");
  });
});
