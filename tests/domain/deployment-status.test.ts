import { describe, expect, it } from "vitest";
import { followsStatus } from "@/lib/domain/deployment-status";

describe("followsStatus", () => {
  it("moves forward through the live phases", () => {
    expect(followsStatus("planning", "awaiting_approval")).toBe(true);
    expect(followsStatus("applying", "verifying")).toBe(true);
    expect(followsStatus("verifying", "succeeded")).toBe(true);
    expect(followsStatus("applying", "failed")).toBe(true);
    expect(followsStatus("awaiting_approval", "cancelled")).toBe(true);
  });
  it("never rewinds a finished or later phase", () => {
    expect(followsStatus("succeeded", "verifying")).toBe(false);
    expect(followsStatus("verifying", "applying")).toBe(false);
    expect(followsStatus("cancelled", "applying")).toBe(false);
    expect(followsStatus("rolled_back", "rolling_back")).toBe(false);
  });
  it("lets a finished deployment be rolled back, and a rollback hand back any outcome", () => {
    expect(followsStatus("succeeded", "rolling_back")).toBe(true);
    expect(followsStatus("failed", "rolling_back")).toBe(true);
    for (const s of ["succeeded", "failed", "cancelled", "rolled_back", "applying"] as const)
      expect(followsStatus("rolling_back", s)).toBe(true);
  });
});
