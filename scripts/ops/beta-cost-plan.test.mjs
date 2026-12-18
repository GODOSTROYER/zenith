import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { estimateBetaCost } from "./beta-cost-plan.mjs";

function plan() {
  return {
    region: "us-east-1",
    ceilingCents: 1200,
    reserveCents: 300,
    lines: ["control", "database", "network", "runtime", "build", "logs", "storage", "transfer", "cleanup"]
      .map((kind) => ({ id: kind, kind, quantity: 2, rateUsd: 0.5, evidence: "fixture estimate" })),
  };
}

test("includes cleanup and reserve in ceiling and reports exact equality", () => {
  const estimate = estimateBetaCost(plan());
  assert.equal(estimate.totalCents, 1200);
  assert.equal(estimate.status, "within-estimate");
});
test("one additional unit is over ceiling", () => {
  const input = plan();
  input.lines[5].quantity++;
  assert.equal(estimateBetaCost(input).status, "over-ceiling");
});
test("missing category is incomplete rather than a passing estimate", () => {
  const input = plan();
  input.lines = input.lines.filter((item) => item.kind !== "transfer");
  assert.deepEqual(estimateBetaCost(input).missing, ["transfer"]);
  assert.equal(estimateBetaCost(input).status, "incomplete");
});
test("zero usage is explicit and still requires a pricing basis", () => {
  const input = plan();
  input.lines[0].quantity = 0;
  assert.equal(estimateBetaCost(input).lines[0].estimatedCents, 0);
  input.lines[0].evidence = " ";
  assert.throws(() => estimateBetaCost(input));
});
test("rejects negative, nonnumeric, nonfinite and unsafe rates and units", () => {
  for (const value of [-1, "1", NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    for (const key of ["quantity", "rateUsd"]) {
      const input = plan();
      input.lines[0][key] = value;
      assert.throws(() => estimateBetaCost(input));
    }
  }
});
test("rejects duplicate IDs and omitted reserve", () => {
  const input = plan();
  input.lines.push(input.lines[0]);
  assert.throws(() => estimateBetaCost(input), /unique/);
  assert.throws(() => estimateBetaCost({ ...plan(), reserveCents: 0 }), /reserve/);
});
test("rounds fractional cents up", () => {
  const input = plan();
  input.lines[0].quantity = 1;
  input.lines[0].rateUsd = 1.001;
  assert.equal(estimateBetaCost(input).lines[0].estimatedCents, 101);
});

test("CLI flags the five-app illustrative plan above its entered ceiling", () => {
  const args = ["./beta-cost-plan.mjs", "./fixtures/beta-mumbai-small.estimate.json"]
    .map((path) => fileURLToPath(new URL(path, import.meta.url)));
  const result = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.equal(result.status, 2);
  const estimate = JSON.parse(result.stdout);
  assert.equal(estimate.status, "over-ceiling");
  assert.equal(estimate.totalCents, 40890);
});
