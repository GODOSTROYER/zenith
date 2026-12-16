/**
 * 03 New project — the name check, the slug preview, and the name ideas stub.
 */
import { describe, expect, it } from "vitest";
import { slugify, uniqueName } from "@/lib/importers/types";
import { projects } from "@/lib/stubs/projects";
import {
  PROJECT_NAME_MAX,
  checkProjectName,
  projectSlugPreview,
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

  it("is labelled example data with an honest label", async () => {
    const result = await projects.suggestName(ws, {});
    expect(result.provenance).toBe("example");
    expect(projects.suggestName.info.label).toBe("Name ideas are examples — any name works");
  });

  it("offers a new name on every attempt", async () => {
    const names: string[] = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      names.push((await projects.suggestName(ws, { taken: ["atlas"], attempt })).data.name);
    }
    for (let i = 1; i < names.length; i++) expect(names[i]).not.toBe(names[i - 1]);
    expect(new Set(names).size).toBe(names.length);
  });

  it("is deterministic for the same arguments", async () => {
    const a = await projects.suggestName(ws, { taken: ["atlas"], attempt: 3 });
    const b = await projects.suggestName(ws, { taken: ["atlas"], attempt: 3 });
    expect(a).toEqual(b);
  });

  it("never suggests a taken name, and every suggestion passes the name check", async () => {
    const existing = ["Atlas", "Orbit", "Meridian", "Vega"].map((name) => ({ name, slug: slugify(name) }));
    for (let attempt = 0; attempt < 40; attempt++) {
      const { data } = await projects.suggestName(ws, { taken: existing.map((p) => p.slug), attempt });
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
      const { data } = await projects.suggestName(ws, { taken, attempt });
      expect(taken).not.toContain(data.slug);
      seen.add(data.name);
    }
    expect(seen.size).toBe(5);
  });
});
