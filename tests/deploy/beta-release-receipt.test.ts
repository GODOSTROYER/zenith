// The same offline, dependency-free CLI suite also runs under the project's normal Vitest entry point.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

test("beta release receipt CLI and its rejection cases", () => {
  const suite = fileURLToPath(new URL("./beta-release-receipt.test.mjs", import.meta.url));
  const text = execFileSync(process.execPath, ["--test", "--test-reporter=tap", suite], {
    encoding: "utf8",
    timeout: 15_000,
  });
  expect(text).toMatch(/^# fail 0$/m);
  expect(text).toMatch(/^# pass [1-9][0-9]*$/m);
});
