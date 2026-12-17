import { describe, expect, it } from "vitest";
import { emptyViewHistory, recordView, travelView, type CanvasView } from "@/components/map/view-history";

const view = (zoom = 1, hidden: CanvasView["hidden"] = [], x = 0): CanvasView => ({
  viewport: { x, y: 0, zoom }, hidden,
});

describe("canvas view history", () => {
  it("restores pan, zoom and the visible layer set together; redo retraces the same view", () => {
    const before = view(1, [], 23);
    const after = view(1.4, ["service"], 113);
    const undo = travelView(recordView(emptyViewHistory(), before), after, "undo")!;
    expect(undo.view).toEqual(before);
    expect(travelView(undo.history, before, "redo")?.view).toEqual(after);
  });

  it("does not report a no-op zoom boundary as something to undo", () => {
    const before = view(1.6);
    expect(travelView(recordView(emptyViewHistory(), before), view(1.6), "undo")).toBeNull();
  });

  it("ignores near-identical view origins and layer ordering", () => {
    const before = view(1.2, ["service", "route"], 5);
    const same = view(1.2, ["route", "service"], 5.04);
    expect(travelView(recordView(emptyViewHistory(), before), same, "undo")).toBeNull();
  });

  it("discards the redo chain after a new change; each environment starts empty", () => {
    const a = view(1), b = view(1.3);
    const undo = travelView(recordView(emptyViewHistory(), a), b, "undo")!;
    const branched = recordView(undo.history, a);
    expect(branched.future).toEqual([]);
    expect(travelView(emptyViewHistory(), b, "undo")).toBeNull();
  });

  it("caps long sessions without losing the latest action", () => {
    let h = emptyViewHistory();
    for (let i = 0; i < 200; i++) h = recordView(h, view(1, [], i));
    expect(h.past).toHaveLength(32);
    expect(travelView(h, view(1, [], 200), "undo")?.view.viewport.x).toBe(199);
  });
});
