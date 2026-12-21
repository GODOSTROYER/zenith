/** The agent-link approval screen starts from exactly the requested scopes (auth audit M2). DOM only; fetch is a double. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LinkApproval, { requestedScopeSet } from "@/app/(product)/agent/link/link-approval";

const linkRequest = (requestedScopes: string[]) => ({
  userCode: "AAAA-2222",
  client: { name: "curl-audit", version: null, label: null, unverified: true },
  requestedScopes,
  startedAt: "2026-12-09T10:00:00.000Z",
  expiresAt: "2026-12-09T10:10:00.000Z",
  status: "pending",
  subject: "alice",
  workspaces: [{ id: "ws_1", name: "Atlas", role: "admin" }],
  projects: [{ id: "prj_a", workspaceId: "ws_1", name: "Shop" }],
  environments: [],
  maxDays: 30,
});

let host: HTMLDivElement, root: Root;
const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/agent/link?code=AAAA2222");
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const reply = (data: unknown) => ({ ok: true, json: async () => data });
const box = (name: string) => {
  const label = [...host.querySelectorAll("label")].find((candidate) => candidate.textContent === name)!;
  return host.querySelector<HTMLInputElement>(`#${CSS.escape(label.htmlFor)}`)!;
};
const render = async (requested: string[]) => {
  fetchMock.mockResolvedValueOnce(reply(linkRequest(requested)));
  await act(async () => root.render(<LinkApproval />));
  await act(async () => { await Promise.resolve(); });
};

describe("link approval scopes", () => {
  it("ticks exactly read and plan when the program asked for read,plan (no write)", async () => {
    await render(["read", "plan"]);
    expect(box("read").checked).toBe(true); expect(box("read").disabled).toBe(true);
    expect(box("plan").checked).toBe(true); expect(box("plan").disabled).toBe(false);
    for (const scope of ["write", "publish", "export", "logs"]) {
      expect(box(scope).checked, scope).toBe(false);
      // Not requested: the person can narrow, never widen.
      expect(box(scope).disabled, scope).toBe(true);
    }
  });

  it("sends only the requested scopes on approval, and narrowing is still possible", async () => {
    await render(["read", "plan", "write"]);
    expect(box("write").checked).toBe(true);
    await act(async () => box("write").click());
    expect(box("write").checked).toBe(false);
    await act(async () => box("Shop").click());
    fetchMock.mockResolvedValueOnce(reply({ status: "approved" }));
    const approve = [...host.querySelectorAll("button")].find((candidate) => candidate.textContent?.includes("Approve and issue"))!;
    await act(async () => approve.click());
    const [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toBe("/api/integrations/agent/link/approve");
    expect(JSON.parse(init.body).scopes).toEqual(["read", "plan"]);
  });

  it("always includes read and keeps the catalog order", () => {
    expect(requestedScopeSet([])).toEqual(["read"]);
    expect(requestedScopeSet(["logs", "plan"])).toEqual(["read", "plan", "logs"]);
    expect(requestedScopeSet(["plan", "bogus"])).toEqual(["read", "plan"]);
  });
});
