import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mergeJournal, providerOutputNote, type DeploymentJournalLine, type DeploymentLogSnapshot } from "@/lib/view/deployment-log-journal";
import type { DeploymentLog } from "@/lib/client/project-views-deployment-log";

const client = vi.hoisted(() => ({ useJson: vi.fn(), api: vi.fn() }));
vi.mock("@/lib/client/api", () => client);
const { useDeploymentLog } = await import("@/lib/client/project-views-deployment-log");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const line = (seq: number): DeploymentJournalLine => ({ seq, ts: "2026-01-01T00:00:00.000Z", stepId: "step-build", stream: "provider", line: `l${seq}` });
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => line(from + i));
const snap = (o: Partial<DeploymentLogSnapshot>): DeploymentLogSnapshot => ({ deploymentId: "d1", view: "build", origin: "workflow-journal", providerOutput: "collected", providerReason: null,
  runStatus: "failed", buildStep: "failed", limited: false, older: null, lines: [], ...o });

let root: Root, seen: DeploymentLog;
function Probe({ id }: { id: string }) { seen = useDeploymentLog(id, "build"); return null; }
const render = (data: DeploymentLogSnapshot | undefined, id = "d1") => act(async () => { client.useJson.mockReturnValue({ data, loading: !data, error: undefined, refresh: () => undefined }); root.render(<Probe id={id} />); });
beforeEach(() => { client.useJson.mockReset(); client.api.mockReset(); root = createRoot(document.createElement("div")); });
afterEach(() => act(async () => root.unmount()));
const pollMs = () => client.useJson.mock.calls.at(-1)![1];

describe("useDeploymentLog", () => {
  it("polls while output can still arrive and stops when it is all here", async () => {
    await render(snap({ runStatus: "releasing" as never, providerOutput: "collecting", lines: range(0, 2) }));
    expect(pollMs()).toBeGreaterThan(0);
    await render(snap({ lines: range(0, 4) }));
    expect(pollMs()).toBe(0);
    expect(seen.lines.map((l) => l.seq)).toEqual([0, 1, 2, 3, 4]);
    expect(seen.loadOlder).toBeUndefined();
  });
  it("loads older pages once each and keeps them when a newer snapshot arrives", async () => {
    await render(snap({ lines: range(200, 299), older: 200, limited: true }));
    client.api.mockResolvedValueOnce(snap({ lines: range(100, 199), older: 100 }));
    await act(async () => seen.loadOlder!());
    expect(client.api).toHaveBeenCalledWith("/api/deployments/d1/logs?view=build&before=200");
    await render(snap({ lines: range(205, 304), older: 205, limited: true }));
    expect(seen.lines.map((l) => l.seq)).toEqual(range(100, 304).map((l) => l.seq));
    client.api.mockRejectedValueOnce(new Error("no"));
    await act(async () => seen.loadOlder!());
    expect(seen).toMatchObject({ olderFailed: true, loadingOlder: false });
    expect(seen.lines).toHaveLength(205);
  });
  it("drops build output from the screen once the reader may no longer see it", async () => {
    await render(snap({ lines: range(0, 3) }));
    await render(snap({ lines: [line(0)], providerOutput: "unavailable", providerReason: { code: "not_permitted", message: "", fix: "", retryable: false } }));
    expect(seen.lines.map((l) => l.seq)).toEqual([0]);
  });
  it("never shows one deployment's lines under another", async () => {
    await render(snap({ lines: range(0, 3) }));
    await render(snap({ lines: range(0, 3) }), "d2");
    expect(seen.lines).toEqual([]);
    expect(seen.snapshot).toBeUndefined();
  });
});

describe("journal helpers", () => {
  it("starts again rather than hide a hole", () => {
    expect(mergeJournal({ lines: range(0, 99), older: null }, { lines: range(150, 249), older: 150 })).toEqual({ lines: range(150, 249), older: 150 });
    expect(mergeJournal({ lines: range(0, 99), older: null }, { lines: range(50, 120), older: 50 }).lines).toEqual(range(0, 120));
  });
  it("has a sentence for every state and never calls masking complete", () => {
    expect(providerOutputNote({ providerOutput: "collected" })).toMatch(/can still show/);
    expect(providerOutputNote({ providerOutput: "unavailable", providerReason: { code: "throttled", message: "M.", fix: "F.", retryable: true } })).toBe("M. F.");
    expect(providerOutputNote({ providerOutput: "not-collected" })).toMatch(/No cloud build output/);
  });
});
