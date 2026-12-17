import { describe, expect, it } from "vitest";
import { sources } from "@/lib/stubs/sources";
import {
  deliveryDateLine,
  emptyPushesText,
  filterPushes,
  parsePushFilter,
  PUSH_STATUS,
  shortSha,
  utcClock,
} from "@/lib/view/deploys-source";

describe("push filtering", () => {
  it("filters the example pushes by status and keeps all for 'all'", async () => {
    const { data } = await sources.pushes("prj-atlas", { status: "all" }, { now: "2026-12-15T10:03:00.000Z" });
    expect(filterPushes(data.pushes, "all")).toHaveLength(3);
    expect(filterPushes(data.pushes, "failed").map((p) => p.message)).toEqual(["Fix upload retries"]);
    expect(filterPushes(data.pushes, "skipped").map((p) => p.message)).toEqual(["Update the docs"]);
  });

  it("parses ?filter= defensively", () => {
    expect(parsePushFilter("failed")).toBe("failed");
    expect(parsePushFilter("skipped")).toBe("skipped");
    expect(parsePushFilter("delivered")).toBe("all");
    expect(parsePushFilter(null)).toBe("all");
  });

  it("has an empty sentence per filter and the design's status words", () => {
    expect(emptyPushesText("failed")).toBe("No failed deliveries.");
    expect(PUSH_STATUS.delivered).toEqual({ label: "Delivered", tone: "ok" });
    expect(PUSH_STATUS.skipped.label).toBe("Skipped");
    expect(PUSH_STATUS.failed).toEqual({ label: "Failed", tone: "err" });
  });
});

describe("UTC times", () => {
  it("prints the clock and the delivery date line in UTC", () => {
    expect(utcClock("2026-12-15T09:48:30.000Z")).toBe("09:48");
    expect(deliveryDateLine("2026-12-15T09:48:00.000Z", "2026-12-15T23:59:00.000Z")).toBe("Today · 09:48 UTC");
    expect(deliveryDateLine("2026-12-14T09:48:00.000Z", "2026-12-15T00:01:00.000Z")).toBe("Yesterday · 09:48 UTC");
    expect(deliveryDateLine("2026-12-01T09:48:00.000Z", "2026-12-15T00:01:00.000Z")).toBe("1 Dec 2026 · 09:48 UTC");
    expect(shortSha("a319f2c0de")).toBe("a319f2c");
  });
});
