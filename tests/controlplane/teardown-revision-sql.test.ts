/** The custody predicate must stay one fixed text, so it repeats the shared SQL instead of calling for it. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { attemptedRevisionSql } from "@/lib/controlplane/db/repos/operations";

describe("which revision a teardown is of when nothing is deployed", () => {
  it("is asked with the same SQL when the plan is used as when it is made", () => {
    const source = readFileSync("src/lib/controlplane/db/repos/plan-artifact-product-authority.ts", "utf8");
    expect(source).toContain(attemptedRevisionSql("$1", "e.id"));
  });
});
