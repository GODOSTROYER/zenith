/**
 * 03 New project — the name check, the slug preview, and local name suggestions.
 */
import { describe, expect, it } from "vitest";
import { slugify, uniqueName } from "@/lib/importers/types";
import {
  PROJECT_NAME_MAX,
  checkProjectName,
  projectSlugPreview,
  suggestProjectName,
} from "@/lib/view/workspace-home-new-project";

const EXISTING = [
  { name: "Atlas", slug: "atlas" },
  { name: "Orbit Labs", slug: "orbit-labs" },
];

describe("projectSlugPreview", () => {
  it("uses the server's slug rule", () => {
    for (const name of ["My Shop", "  Payments API v2 ", "ÄÖ cafe", "2024 launch", "a"]) {
      expect(projectSlugPreview(name)).toBe(slugify(name.trim(), "project"));
    }
    expect(projectSlugPreview("My Shop")).toBe("my-shop");
    expect(projectSlugPreview("!!")).toBe("project");
  });
});

describe("checkProjectName", () => {
  it("refuses an empty or blank name", () => {
    expect(checkProjectName("")).toMatchObject({ ok: false, reason: "empty", message: "Enter a project name." });
    expect(checkProjectName("   ")).toMatchObject({ ok: false, reason: "empty" });
  });

  it("accepts a fresh name and returns its slug", () => {
    expect(checkProjectName(" Northwind ", EXISTING)).toEqual({ ok: true, slug: "northwind" });
  });

  it("refuses a name over the limit and says how long it is", () => {
    const long = "x".repeat(PROJECT_NAME_MAX + 1);
    const check = checkProjectName(long);
    expect(check).toMatchObject({ ok: false, reason: "too_long" });
    expect(!check.ok && check.message).toContain(`${PROJECT_NAME_MAX} characters`);
    expect(checkProjectName("x".repeat(PROJECT_NAME_MAX)).ok).toBe(true);
  });

  it("refuses a name whose slug an existing project already has, naming that project", () => {
    for (const name of ["atlas", "ATLAS", "Atlas!", "orbit labs"]) {
      const check = checkProjectName(name, EXISTING);
      expect(check.ok).toBe(false);
      expect(!check.ok && check.reason).toBe("taken");
    }
    const check = checkProjectName("atlas", EXISTING);
    expect(!check.ok && check.message).toBe("“Atlas” already uses /p/atlas. Choose a different name.");
  });

  it("only flags what the server would otherwise rename", () => {
    // the server de-duplicates to "atlas-2"; a free slug is left alone
    expect(uniqueName("atlas", ["atlas"])).toBe("atlas-2");
    expect(checkProjectName("Atlas 2", EXISTING).ok).toBe(true);
  });
});

describe("projects.suggestName", () => {
  const ws = "ws-kepler";

  it("avoids the only available base name on the second attempt by offering a suffixed alternative", () => {
    const first = suggestProjectName(ws, []);
    const all = Array.from({length:16}, (_, i) => suggestProjectName(ws, [], i).slug);
    const taken = all.filter((slug) => slug !== first.slug);
    expect(suggestProjectName(ws, taken, 0)).toEqual(first);
    expect(suggestProjectName(ws, taken, 1).slug).not.toBe(first.slug);
  });

  it("offers a new name on every attempt", async () => {
    const names: string[] = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      names.push(suggestProjectName(ws, ["atlas"], attempt).name);
    }
    for (let i = 1; i < names.length; i++) expect(names[i]).not.toBe(names[i - 1]);
    expect(new Set(names).size).toBe(names.length);
  });

  it("is deterministic for the same arguments", async () => {
    const a = suggestProjectName(ws, ["atlas"], 3);
    const b = suggestProjectName(ws, ["atlas"], 3);
    expect(a).toEqual(b);
  });

  it("never suggests a taken name, and every suggestion passes the name check", async () => {
    const existing = ["Atlas", "Orbit", "Meridian", "Vega"].map((name) => ({ name, slug: slugify(name) }));
    for (let attempt = 0; attempt < 40; attempt++) {
      const data = suggestProjectName(ws, existing.map((p) => p.slug), attempt);
      expect(data.slug).toBe(projectSlugPreview(data.name));
      expect(checkProjectName(data.name, existing).ok).toBe(true);
    }
  });

  it("still finds a free name when every word is used", async () => {
    const words = ["Atlas", "Orbit", "Meridian", "Vega", "Halcyon", "Lumen", "Cirrus", "Juniper",
      "Northwind", "Solstice", "Tidewater", "Kestrel", "Aurora", "Basalt", "Cobalt", "Harbor"];
    const taken = [...words.map((w) => slugify(w)), "atlas-2", "orbit-2"];
    const seen = new Set<string>();
    for (let attempt = 0; attempt < 5; attempt++) {
      const data = suggestProjectName(ws, taken, attempt);
      expect(taken).not.toContain(data.slug);
      seen.add(data.name);
    }
    expect(seen.size).toBe(5);
  });
});
