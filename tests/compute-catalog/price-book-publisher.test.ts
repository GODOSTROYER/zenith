import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { publishPriceBook } from "../../scripts/cost/price-book";
import { priceBookPath, readPriceBook } from "@/lib/compute-catalog/price-book";

let dir: string, file: string, input: string;
const option = { provider: "aws", region: "us-east-1", zone: "use1-az1", model: "spot", id: "fixture", hourlyUsd: "0.04", instanceType: "m7i.large",
  source: "synthetic", retrievedAt: "2026-12-01T00:00:00Z", effectiveAt: "2026-12-01T00:00:00Z", expiresAt: "2026-12-01T00:10:00Z" };
const publish = (paths: string[], workspace = "w") => publishPriceBook(["publish", "--workspace", workspace, "--environment", "e", "--dir", dir, ...paths]);
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "zenith-price-book-"));
  file = priceBookPath(dir, "w", "e");
  input = join(dir, "aws-options.json");
  await writeFile(input, JSON.stringify([option]));
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
describe("scoped price book publication", () => {
  it("resolves the canonical scope and publishes operator fragments to the API reader's path", async () => {
    expect(await publish(["--options", input], " w ")).toEqual({ file, options: 1, charges: 0 });
    expect(await readPriceBook("w", "e", dir)).toMatchObject({ workspaceId: "w", options: [option] });
  });
  it("preserves the current file on a conflicting duplicate and concurrent writer", async () => {
    await publish(["--options", input]);
    const previous = await readFile(file);
    await expect(publish(["--options", input, "--options", input])).rejects.toThrow(/duplicate/i);
    const writer = new DatabaseSync(file + ".lock.sqlite");
    try {
      writer.exec("BEGIN IMMEDIATE");
      await expect(publish(["--options", input])).rejects.toThrow(/lock|busy/i);
    } finally { writer.close(); }
    expect(await readFile(file)).toEqual(previous);
  });
  it("rejects output aliases in source and binding files without overwriting the source", async () => {
    await writeFile(file, JSON.stringify([option]));
    const alias = join(dir, "alias");
    await symlink(file, alias);
    await expect(publish(["--options", alias])).rejects.toThrow(/separate/);
    const binding = join(dir, "binding.json");
    await writeFile(binding, JSON.stringify([{db: alias}]));
    await expect(publish(["--bindings", binding])).rejects.toThrow(/separate/);
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual([option]);
  });
});
