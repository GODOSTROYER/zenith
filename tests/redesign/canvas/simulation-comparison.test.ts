import { describe, expect, it } from "vitest";
import { scaleOverlay } from "@/components/map/simulation-comparison";

const services = [{ id: "api", replicas: 3 }, { id: "worker", replicas: 10 }];

describe("scale comparison without infrastructure edits", () => {
  it("shows the inspector's default on the actual first service without changing the manifest", () => {
    expect(scaleOverlay(services)).toEqual({ id: "api", from: 3, to: 4 });
    expect(services[0].replicas).toBe(3);
  });
  it("uses the requested node and validated target, including an explicit scale down", () => {
    expect(scaleOverlay(services, "worker", "2")).toEqual({ id: "worker", from: 10, to: 2 });
    expect(scaleOverlay(services, "worker", "bogus")?.to).toBe(10);
  });
  it("never substitutes a different node for a stale id or invents one in an empty environment", () => {
    expect(scaleOverlay(services, "from-another-project", "5")).toBeUndefined();
    expect(scaleOverlay([])).toBeUndefined();
  });
});
