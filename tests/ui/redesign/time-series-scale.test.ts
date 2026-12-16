import { describe, expect, it } from "vitest";
import { areaPath, chartScale, extent, linePath, linearScale, niceStep, niceTicks } from "@/components/ui/time-series-scale";
import { placeCoach } from "@/components/ui/coach-mark";
import { clampStep } from "@/components/ui/stepper";
import { stackShares } from "@/components/ui/stack-bar";

describe("time-series-scale", () => {
  it("finds the extent of finite values", () => {
    expect(extent([3, NaN, -1, 7])).toEqual([-1, 7]);
    expect(extent([])).toBeNull();
  });

  it("picks 1/2/2.5/5 steps and nice covering ticks", () => {
    expect(niceStep(10, 4)).toBe(2.5);
    expect(niceStep(1.8, 4)).toBe(0.5);
    expect(niceTicks(0, 1.8, 4)).toEqual([0, 0.5, 1, 1.5, 2]);
    expect(niceTicks(0, 100, 4)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(5, 5).length).toBeGreaterThan(1);
  });

  it("maps linearly and handles a flat domain", () => {
    expect(linearScale([0, 10], [0, 100])(2.5)).toBe(25);
    expect(linearScale([5, 5], [0, 100])(5)).toBe(50);
  });

  it("builds line and closed area paths, skipping gaps", () => {
    const id = (v: number) => v;
    expect(linePath([{ x: 0, y: 1 }, { x: 1, y: NaN }, { x: 2, y: 3 }], id, id)).toBe("M0 1L2 3");
    expect(areaPath([{ x: 0, y: 1 }, { x: 2, y: 3 }], id, id, 10)).toBe("M0 1L2 3L2 10L0 10Z");
  });

  it("starts the y axis at zero, includes the threshold, and inverts y", () => {
    const s = chartScale({
      data: [{ x: 0, y: 0.2 }, { x: 10, y: 0.6 }],
      include: [1],
      width: 200,
      height: 100,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    expect(s.yDomain[0]).toBe(0);
    expect(s.yDomain[1]).toBeGreaterThanOrEqual(1);
    expect(s.y(s.yDomain[0])).toBe(100);
    expect(s.x(10)).toBe(200);
  });
});

describe("pure helpers beside primitives", () => {
  it("clamps and snaps stepper values", () => {
    expect(clampStep(11, 1, 10, 1)).toBe(10);
    expect(clampStep(0, 1, 10, 1)).toBe(1);
    expect(clampStep(23, 0, 100, 10)).toBe(20);
  });

  it("places a coach mark to the right, flipping and clamping", () => {
    const vp = { width: 1440, height: 900 };
    const card = { width: 352, height: 200 };
    expect(placeCoach({ top: 500, left: 600, width: 160, height: 48 }, card, vp).side).toBe("right");
    expect(placeCoach({ top: 500, left: 1200, width: 160, height: 48 }, card, vp).side).toBe("left");
    const low = placeCoach({ top: 880, left: 600, width: 160, height: 10 }, card, vp);
    expect(low.top + card.height).toBeLessThanOrEqual(vp.height - 12);
  });

  it("shares a stack bar proportionally", () => {
    expect(stackShares([65, 35, 0])).toEqual([65, 35, 0]);
    expect(stackShares([0, 0])).toEqual([0, 0]);
  });
});
