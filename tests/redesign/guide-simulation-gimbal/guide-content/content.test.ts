import { describe, expect, it } from "vitest";
import { TOURS, tourForWorkspaceEntry } from "@/components/guide/content/tours";
import { TIPS } from "@/components/guide/content/tips";
import { EXPLAIN, explainScreenFor } from "@/components/guide/content/explain";
import { TOUR_HOOKS } from "@/components/guide/content/hooks";

const sentences = (s: string) => s.split(/[.!?](?:\s|$)/).filter((x) => x.trim().length > 0).length;
const tour = (id: string) => TOURS.find((t) => t.id === id)!;

const allCopy = [
  ...TOURS.flatMap((t) => t.steps.flatMap((s) => [s.context, s.title, s.body])),
  ...TIPS.flatMap((t) => [t.context, t.title, t.body]),
  ...Object.values(EXPLAIN).flatMap((e) => [e.title, e.body]),
];

describe("tours", () => {
  it("has the four tours with at least one step and unique step ids", () => {
    expect(TOURS.map((t) => t.id)).toEqual(["workspace", "projects", "access", "canvas"]);
    for (const t of TOURS) {
      expect(t.steps.length).toBeGreaterThan(0);
      expect(new Set(t.steps.map((s) => s.id)).size).toBe(t.steps.length);
    }
  });

  it("matches the eligible V3 workspace tips and unchanged canvas reference", () => {
    expect(tour("workspace").steps).toHaveLength(3);
    expect(tour("projects").steps).toHaveLength(3);
    expect(tour("access").steps).toHaveLength(1);
    expect(tour("canvas").steps).toHaveLength(4);
    expect(tour("workspace")).toMatchObject({ audience: "empty-workspace", skipLabel: "Skip tour" });
    expect(tour("workspace").steps[0]).toMatchObject({ anchor: "new-project", context: "Workspace tour", title: "Start with an empty project", drawn: false });
    expect(tour("projects").steps[0]).toMatchObject({ anchor: "project-card", context: "Workspace tour", title: "Open a project", drawn: false });
    expect(tour("access").skipLabel).toBeUndefined();
    expect(tour("access").steps[0]).toMatchObject({ anchor: "get-access", context: "Workspace tour", title: "Project access comes from your workspace", primary: "Got it" });
    expect(tour("canvas").steps.map((s) => s.anchor)).toEqual(["canvas-node", "gimbal-pill", "add-service", "env-pill"]);
    expect(tour("canvas").steps[0]).toMatchObject({ context: "Canvas", title: "Start with a service", drawn: true });
  });

  it("binds the first coach to the current primary, including when the workspace role changes", () => {
    const empty = tour("workspace");
    const original = empty.steps[0];
    const admin = tourForWorkspaceEntry(empty, new Set(["first-github-import", "workspace-tabs"]))!;
    expect(admin.steps[0]).toMatchObject({ id: original.id, anchor: "first-github-import", placement: "bottom", title: "Import starts a draft" });
    expect(admin.steps[0].body).toContain("nothing deploys on import");
    expect(admin.steps.slice(1)).toEqual(empty.steps.slice(1));
    // Resolving the admin tip never rewrites the shared editor definition.
    expect(tourForWorkspaceEntry(empty, new Set(["new-project"]))?.steps[0]).toBe(original);
    expect(tourForWorkspaceEntry(empty, new Set(["workspace-tabs"]))).toBeUndefined();
    expect(tourForWorkspaceEntry(tour("access"), new Set(["get-access"]))?.steps[0].anchor).toBe("get-access");
    const id = admin.steps[0].anchor;
    expect(TOUR_HOOKS.some(h => h.id === id)).toBe(true);
    expect(EXPLAIN[id].title).toBe("Import from GitHub");
  });

  it("keeps reference-v1 canvas copy separate from V3 workspace copy", () => {
    for (const t of TOURS) t.steps.forEach((s, i) => expect(s.drawn).toBe(t.id === "canvas" && i === 0));
  });

  it("offers the workspace tours on /overview only", () => {
    for (const id of ["workspace", "projects", "access"]) {
      const r = tour(id).route;
      expect(r.test("/overview")).toBe(true);
      expect(r.test("/overview/x")).toBe(false);
      expect(r.test("/p/atlas/overview")).toBe(false);
    }
  });

  it("offers the canvas tour on /p/<slug> exactly", () => {
    const r = tour("canvas").route;
    expect(r.test("/p/atlas")).toBe(true);
    expect(r.test("/p/atlas/deploys")).toBe(false);
    expect(r.test("/p/atlas/setup")).toBe(false);
    expect(r.test("/p/")).toBe(false);
    expect(r.test("/overview")).toBe(false);
  });
});

describe("tips", () => {
  it("has unique ids and the drawn copy", () => {
    expect(new Set(TIPS.map((t) => t.id)).size).toBe(TIPS.length);
    expect(TIPS.map((t) => [t.id, t.anchor, t.context, t.title])).toEqual([
      ["new-project-name", "project-name", "New project", "Name your project"],
      ["first-service", "first-service-options", "First service", "Choose one part of your app"],
      ["review-estimate", "review-estimate", "Review changes", "Check the monthly estimate"],
    ]);
    expect(TIPS.every((t) => t.drawn)).toBe(true);
  });

  it("matches their routes and not neighbours", () => {
    const [name, first, review] = TIPS;
    expect(name.route.test("/projects/new")).toBe(true);
    expect(name.route.test("/projects/new/x")).toBe(false);
    expect(first.route.test("/p/meridian/setup")).toBe(true);
    expect(first.route.test("/p/meridian/setup/review")).toBe(false);
    expect(first.route.test("/p/meridian")).toBe(false);
    expect(review.route.test("/p/meridian/setup/review")).toBe(true);
    expect(review.route.test("/p/meridian/setup")).toBe(false);
    expect(review.route.test("/p/meridian/setup/deploy/d1")).toBe(false);
  });
});

describe("hooks and explain", () => {
  it("lists every anchor the content uses", () => {
    const ids = new Set(TOUR_HOOKS.map((h) => h.id));
    expect(ids.size).toBe(TOUR_HOOKS.length);
    const used = [...TOURS.flatMap((t) => t.steps.map((s) => s.anchor)), ...TIPS.map((t) => t.anchor), ...Object.keys(EXPLAIN)];
    for (const a of used) expect(ids, a).toContain(a);
  });

  it("has an explanation for every hook", () => {
    for (const h of TOUR_HOOKS) {
      expect(EXPLAIN[h.id], h.id).toBeDefined();
      expect(EXPLAIN[h.id].title.length).toBeGreaterThan(0);
    }
  });

  it("marks workspace-tabs as in the tree", () => {
    expect(TOUR_HOOKS.find((h) => h.id === "workspace-tabs")?.status).toBe("in tree");
  });

  it("names the drawn screens", () => {
    const q = (s = "") => new URLSearchParams(s);
    expect(explainScreenFor("/p/atlas", q()).label).toBe("Canvas");
    expect(explainScreenFor("/overview", q()).label).toBe("Projects");
    expect(explainScreenFor("/p/meridian/setup/review", q("env=e1")).label).toBe("Deployment review");
    expect(explainScreenFor("/p/atlas", q("panel=review")).label).toBe("Deployment review");
    expect(explainScreenFor("/p/atlas", q("panel=simulate&service=api")).label).toBe("Simulation");
    expect(explainScreenFor("/p/atlas", q("panel=gimbal")).label).toBe("Gimbal");
    expect(explainScreenFor("/p/atlas", q("panel=nope")).label).toBe("Canvas");
    expect(explainScreenFor("/p/atlas/deploys", q()).label).toBe("Deploys");
    expect(explainScreenFor("/p/atlas/deploys/dep_1", q()).label).toBe("Deployment");
    expect(explainScreenFor("/p/atlas/logs", q("panel=review")).label).toBe("Logs");
    expect(explainScreenFor("/p/atlas/overview", q()).label).toBe("Overview");
    expect(explainScreenFor("/p/atlas/metrics/", q()).label).toBe("Metrics");
    expect(explainScreenFor("/usage", q()).label).toBe("Usage");
    expect(explainScreenFor("/workspace", q()).label).toBe("Settings");
    expect(explainScreenFor("/somewhere/else", q()).label).toBe("This screen");
    expect(explainScreenFor("/p/atlas/unknown/page", q()).label).toBe("This screen");
  });
});

describe("voice", () => {
  it("keeps every body to one or two sentences", () => {
    const bodies = [...TOURS.flatMap((t) => t.steps.map((s) => s.body)), ...TIPS.map((t) => t.body), ...Object.values(EXPLAIN).map((e) => e.body)];
    for (const b of bodies) {
      expect(sentences(b), b).toBeGreaterThanOrEqual(1);
      expect(sentences(b), b).toBeLessThanOrEqual(2);
    }
  });

  it("uses no exclamation marks, straight apostrophes or dollar figures", () => {
    for (const s of allCopy) {
      expect(s, s).not.toMatch(/!/);
      expect(s, s).not.toMatch(/'/);
      expect(s, s).not.toMatch(/\$\d/);
    }
  });
});
