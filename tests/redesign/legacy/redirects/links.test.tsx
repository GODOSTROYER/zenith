/**
 * Links that used to open the old Navigator and Activity pages now go where
 * those pages redirect: the command palette, and the workspace audit log that
 * a project's "Activity" opens (`/workspace/audit?project=<slug>`) — which has
 * to actually read that filter, name the project, and keep the old page's
 * recovery behaviour (older pages reachable, a failed load is an error with a
 * retry, never an empty trail) and its CSV guard.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionEntry } from "@/components/shell/shell-context";
import type { AuditEvent } from "@/lib/domain/types";

const state = vi.hoisted(() => ({
  search: "project=atlas",
  push: vi.fn(),
  urls: [] as string[],
  read: { data: undefined as unknown, error: undefined as unknown },
  refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.search),
  useRouter: () => ({ push: state.push, replace: vi.fn() }),
  usePathname: () => "/workspace/audit",
}));
const boot = {
  workspace: { id: "ws-1", name: "Kepler Labs" },
  projects: [{ id: "p-1", slug: "atlas", name: "Atlas", workspaceId: "ws-1" }],
  environments: [{ id: "env-staging", projectId: "p-1", name: "staging", class: "staging" }],
  members: [],
  catalog: [],
};
vi.mock("@/components/shell/shell-context", () => ({
  useShell: () => ({ boot, error: undefined, refresh: vi.fn() }),
  useShellOptional: () => ({ boot }),
}));
vi.mock("@/lib/client/api", () => ({
  ApiError: class ApiError extends Error {},
  useJson: (url: string | null) => {
    if (url) state.urls.push(url);
    return { ...state.read, loading: false, refresh: state.refresh };
  },
}));

import { paletteRows } from "@/components/shell/command-palette";
import { AuditScreen } from "@/app/(product)/workspace/audit/audit-screen";
import { auditCsv } from "@/components/audit/audit-csv";
import { auditLookup } from "@/components/audit/audit-lookup";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const event = (over: Partial<AuditEvent> = {}): AuditEvent => ({
  id: "audit-1", projectId: "p-1", workspaceId: "ws-1", environmentId: "env-staging",
  ts: "2026-09-01T10:00:00.000Z", actionId: "system.addService",
  actor: { id: "user-1", name: "Ada", type: "user" },
  input: {}, result: "ok", summary: "Added api",
  ...over,
});

describe("command palette", () => {
  const action = (id: string, category: string): ActionEntry => ({ id, title: id, category, requiredRole: "editor", risk: "low" });
  const rows = paletteRows([action("ops.investigate", "operations"), action("workspace.setAutonomy", "navigator")], [{ name: "Atlas", slug: "atlas" }], "admin");
  const find = (key: string) => rows.find((r) => r.key === key);

  it("opens a project's Activity in the audit log, filtered to it", () => {
    expect(find("screen:atlas:activity")?.href).toBe("/workspace/audit?project=atlas");
  });

  it("lists no Navigator screen and sends Gimbal actions to the Gimbal panel", () => {
    expect(rows.some((r) => r.href?.includes("/navigator"))).toBe(false);
    expect(find("action:ops.investigate")?.href).toBe("/p/atlas?panel=gimbal");
    expect(find("action:workspace.setAutonomy")?.href).toBe("/p/atlas?panel=gimbal");
    expect(find("action:workspace.setAutonomy")?.where).toBe("Atlas — Canvas — Gimbal");
  });

  it("still reaches the screens that keep controls the new ones lack", () => {
    for (const seg of ["observe", "revisions", "repository"]) expect(find(`screen:atlas:${seg}`)?.href).toBe(`/p/atlas/${seg}`);
  });
});

describe("audit log as a project's activity", () => {
  let host: HTMLDivElement;
  let unmount: () => void;
  beforeEach(() => {
    state.search = "project=atlas";
    state.urls = [];
    state.read = { data: { events: [event()], nextCursor: "older", total: 51, totalIsExact: true }, error: undefined };
  });
  afterEach(() => { unmount(); host.remove(); vi.clearAllMocks(); });
  const render = () => {
    host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<AuditScreen />));
    unmount = () => act(() => root.unmount());
  };
  const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text);

  it("asks the server for that project only, in this workspace", () => {
    render();
    const url = new URL(state.urls.at(-1)!, "http://x");
    expect(url.pathname).toBe("/api/workspace/audit");
    expect(url.searchParams.get("project")).toBe("atlas");
    expect(url.searchParams.get("workspaceId")).toBe("ws-1");
    expect(url.searchParams.has("env")).toBe(false);
  });

  it("names the project being read and counts the filter, with a way back to everything", () => {
    render();
    expect(host.textContent).toContain("Atlas activity");
    expect(host.textContent).not.toContain("Workspace activity");
    expect(button("Filters (1)")).toBeDefined();
    act(() => button("Clear filters")!.click());
    expect(state.push).toHaveBeenCalledWith("/workspace/audit", { scroll: false });
  });

  it("reads the whole workspace without the filter", () => {
    state.search = "";
    render();
    expect(new URL(state.urls.at(-1)!, "http://x").searchParams.has("project")).toBe(false);
    expect(host.textContent).toContain("Workspace activity");
  });

  it("keeps older history reachable from a page with no matches", () => {
    state.read = { data: { events: [], nextCursor: "older", total: 0, totalIsExact: true }, error: undefined };
    render();
    expect(host.textContent).toContain("No events match your filters on this page.");
    act(() => button("Older activity")!.click());
    expect(new URL(state.urls.at(-1)!, "http://x").searchParams.get("cursor")).toBe("older");
    expect(button("Newer activity")).toBeDefined();
  });

  it("shows a failed load as an error with a retry, never as an empty trail", () => {
    state.read = { data: undefined, error: new Error("Connection interrupted. Retry the request.") };
    render();
    expect(host.textContent).toContain("Connection interrupted");
    expect(host.textContent).not.toContain("No workspace activity recorded yet.");
    act(() => button("Retry")!.click());
    expect(state.refresh).toHaveBeenCalledOnce();
  });
});

describe("audit CSV (the old Activity export's guarantees)", () => {
  const lookup = auditLookup(boot as never);
  it("quotes and escapes, and keeps the column order", () => {
    const [header, row] = auditCsv([event({ summary: 'said "hi", loudly' })], lookup).trim().split("\r\n");
    expect(header.split(",")[0]).toBe("ts");
    expect(row).toContain('"said ""hi"", loudly"');
    expect(row).toContain('"Atlas"');
  });

  it("defuses a cell a spreadsheet would run as a formula", () => {
    expect(auditCsv([event({ summary: '=HYPERLINK("http://evil","click")' })], lookup)).toContain(`"'=HYPERLINK`);
  });
});
