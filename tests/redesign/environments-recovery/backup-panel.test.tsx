import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyManifest } from "@/lib/domain/types";
import { BACKUP_VIEWS, backupUtc, backupView, priorBackupView, restorePreviewDestination } from "@/lib/view/backup-surface";
import { startBackupRehearsal } from "@/lib/view/backup-rehearsal";
import BackupsPanel from "@/components/panels/backups";
import { bind, res, svc } from "../view/fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const state = vi.hoisted(() => ({ set: vi.fn(), open: vi.fn(), role: "admin", env: "preview" }));
const scope = { workspaceId: "workspace", projectId: "project", environmentId: "preview", resourceId: "db", sourceName: "ledger" };
const fixtures = startBackupRehearsal(scope).examplePoints;
vi.mock("@/components/shell/project-context", () => ({
  useProjectData: () => ({
    project: { id: scope.projectId, name: "Atlas", workspaceId: scope.workspaceId, workingManifest: {
      ...emptyManifest(), services: [svc("api", { name: "API" })], resources: [res("db", "postgres", { name: "ledger" })],
      bindings: [bind("b", "api", "db", "sql")],
    } },
    selectedEnvId: state.env, selectedEnv: { id: state.env, projectId: scope.projectId, name: "Preview", connectionId: "sim", region: "test-region" },
    changesets: {},
  }),
}));
vi.mock("@/components/canvas/use-panel-route", () => ({ usePanelRoute: () => ({ set: state.set, open: state.open }) }));
vi.mock("@/components/shell/shell-context", () => ({
  useShell: () => ({ boot: { role: state.role, connections: [{ id: "sim", workspaceId: scope.workspaceId, provider: "sandbox" }] }, catalog: [] }),
  requiredRoleOf: (_: unknown, __: unknown, fallback: string) => fallback,
}));

let root: Root, host: HTMLElement;
beforeEach(() => {
  state.role = "admin"; state.env = "preview";
  vi.clearAllMocks();
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
async function mount(params: Record<string, string | undefined>) {
  await act(async () => root.render(<BackupsPanel close={() => {}} params={Object.fromEntries(
    Object.entries({ resource: "db", ...params }).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  )} />));
}
const b = (label: string) => Array.from(host.querySelectorAll("button")).find(el => el.textContent?.trim() === label);
async function click(label: string) { await act(async () => b(label)!.click()); }
async function follow() { await mount(state.set.mock.lastCall![0]); }

describe("backups recovery preview", () => {
  it("renders every design frame as a preview and never asserts live protection or a switch", async () => {
    const api = vi.spyOn(globalThis, "fetch");
    try {
      for (const view of BACKUP_VIEWS) {
        await mount({ view });
        expect(host.querySelector("[data-provenance=example]")).not.toBeNull();
        expect(host.textContent).toContain("No data, schedule, or connection will change");
        expect(host.textContent).not.toContain("Protected");
        expect(host.textContent).not.toContain("Connection verified");
      }
      expect(api).not.toHaveBeenCalled();
    } finally { api.mockRestore(); }
  });

  it("publishes only a completed synthetic snapshot and leaves no result on cancellation", async () => {
    await mount({});
    await click("Preview backup"); await follow();
    expect(host.textContent).toContain("Snapshot");
    await click("Next rehearsal step");
    await click("Cancel rehearsal");
    expect(host.textContent).toContain("No partial recovery point was kept");
    await click("Backups"); await follow();
    expect(host.textContent).not.toContain("Manual example");
    await click("Preview backup"); await follow();
    for (let i = 0; i < 3; i++) await click("Next rehearsal step");
    expect(host.textContent).toContain("Completed example");
    await click("Backups"); await follow();
    expect(host.textContent).toContain("Manual example");
    expect(host.textContent).toContain("No verified backup reported");
  });

  it("stops an archived rehearsal and never accepts a recovery point from another environment", async () => {
    const point = fixtures[2];
    await mount({ view: "restore", backup: point.id });
    await click("Review copy rehearsal"); await follow();
    expect(host.textContent).toContain("Archived recovery point timed out");
    expect(b("Review readback")).toBeUndefined();
    await click("Cancel copy rehearsal"); await follow();
    expect(host.textContent).toContain("No verified backup reported");
    state.env = "another";
    await mount({ view: "restore", backup: point.id });
    expect(host.textContent).toContain("Recovery point not found");
    expect(b("Review copy rehearsal")).toBeUndefined();
  });

  it("offers a checklist without running a database check or submitting an approval", async () => {
    const api = vi.spyOn(globalThis, "fetch");
    try {
      await mount({ view: "restore", backup: fixtures[0].id });
      await click("Review copy rehearsal"); await follow();
      await click("Review readback"); await follow();
      await click("Review copy checks");
      expect(host.textContent).toContain("Actual readback");
      expect(host.textContent).toContain("Not run");
      expect(host.textContent).toContain("Compare selected counts and invariants");
      await click("Review connection change"); await follow();
      expect(host.textContent).toContain("Switching is disabled");
      expect(host.textContent).toContain("None submitted");
      await click("Review approval requirements"); await follow();
      expect(host.textContent).toContain("No recorded connection switch");
      expect(b("Approve")).toBeUndefined();
      expect(api).not.toHaveBeenCalled();
    } finally { api.mockRestore(); }
  });

  it("keeps the proposed policy local and does not offer a viewer an action", async () => {
    await mount({ view: "schedule" });
    await click("Preview schedule");
    expect(host.textContent).toContain("No schedule was set");
    expect(host.textContent).toContain("Sandbox budget cap");
    expect(host.textContent).toContain("Not set");
    state.role = "viewer";
    await mount({});
    expect(b("Preview backup")!.disabled).toBe(true);
  });

  it("keeps unknown views at the list and recovery times explicitly UTC", () => {
    expect(backupView("bogus")).toBe("list");
    expect(priorBackupView("switch")).toBe("verify");
    expect(restorePreviewDestination(true)).toBe("stopped");
    expect(backupUtc("bad")).toBe("Not available");
    expect(backupUtc("2026-12-14T02:00:00Z")).toContain("02:00 UTC");
  });
});
