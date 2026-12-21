/** B4: a cost that could not be computed must never read as a free one. */
import { describe, expect, it } from "vitest";
import { fmtUsd, UNKNOWN_USD } from "@/lib/format";

describe("fmtUsd", () => {
  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])("renders %s as unknown, not $0.00", (n) => {
    expect(fmtUsd(n)).toBe(UNKNOWN_USD);
    expect(fmtUsd(n, { sign: true })).toBe(UNKNOWN_USD);
    expect(fmtUsd(n)).not.toContain("0.00");
  });

  it("keeps finite formatting unchanged", () => {
    expect(fmtUsd(0)).toBe("$0.00");
    expect(fmtUsd(-0.001)).toBe("$0.00");
    expect(fmtUsd(1240)).toBe("$1\u2009240.00");
    expect(fmtUsd(-12.5)).toBe("−$12.50");
    expect(fmtUsd(3, { sign: true })).toBe("+$3.00");
  });
});
