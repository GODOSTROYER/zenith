/** GitHub App configuration states on the source panel. HTTP replies are test fakes; no live GitHub App is claimed. */
import { beforeEach, describe, expect, it, vi } from "vitest";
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
    expect(text(el)).not.toContain(NOT_CONFIGURED);
    expect(connect(el).disabled).toBe(true);
    type(el.querySelector<HTMLInputElement>('input[maxlength="140"]')!, "acme/web");
    expect(installByName(el).disabled).toBe(true);
    answer(reply({ appConfigured: true, bindings: [] })); await settle();
    expect(text(el)).not.toContain("Checking GitHub App configuration");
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
    expect(connect(el).disabled).toBe(true);
    expect(githubAppNotConfigured(new ApiError("GitHub App not configured.", 503))).toBe(true);
    expect(githubAppNotConfigured(new ApiError("GitHub App not configured.", 400))).toBe(false);
  });
});
