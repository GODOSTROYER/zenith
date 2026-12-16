/**
 * useStagedEdit's state machine through its pure steps, with a mocked action
 * runner: plan → preview (or error), apply → applied (or error, preview kept),
 * and a blocked preview never reaches execute.
 */
import { describe, expect, it, vi } from "vitest";
import type { ActionPlan, ActionResult } from "@/lib/actions/core";
import { ApiError } from "@/lib/client/api";
import {
  applyStep,
  planStep,
  stagedIdempotencyKey,
  toPreview,
  toStagedError,
  type StagedEditRunner,
} from "@/components/canvas/use-staged-edit";

const plan = (patch: Partial<ActionPlan> = {}): ActionPlan => ({
  summary: "Scale api from 1 to 3 replicas",
  details: [],
  costDeltaUsd: 14,
  risk: "low",
  warnings: [],
  requiresApproval: false,
  ...patch,
});

const result = (patch: Partial<ActionResult> = {}): ActionResult =>
  ({ ok: true, summary: "Staged: scale api to 3 replicas", ...patch }) as ActionResult;

function runner(over: Partial<{ plan: () => Promise<ActionPlan>; execute: () => Promise<ActionResult> }> = {}) {
  const planAction = vi.fn(over.plan ?? (async () => plan()));
  const executeAction = vi.fn(over.execute ?? (async () => result()));
  return { planAction, executeAction, runner: { planAction, executeAction } as unknown as StagedEditRunner };
}

const call = { input: { serviceId: "api", replicas: 3 }, scope: { projectId: "p1", environmentId: "staging" } };

describe("planStep", () => {
  it("plan ok → preview with summary, risk and cost delta", async () => {
    const r = runner({ plan: async () => plan({ risk: "medium", costDeltaUsd: 28, warnings: ["restarts api"], requiresApproval: true }) });
    const s = await planStep(r.runner, "system.updateService", call, "editor");
    expect(r.planAction).toHaveBeenCalledWith("system.updateService", call);
    expect(s.at).toBe("preview");
    if (s.at !== "preview") throw new Error("unreachable");
    expect(s.preview).toMatchObject({
      summary: "Scale api from 1 to 3 replicas",
      risk: "medium",
      costDeltaUsd: 28,
      warnings: ["restarts api"],
      requiresApproval: true,
    });
    expect(s.preview.blocked).toBeUndefined();
    expect(s.preview.plan.costDeltaUsd).toBe(28);
  });

  it("plan throws ApiError → error with the server's fix", async () => {
    const r = runner({
      plan: async () => {
        throw new ApiError("Replicas must be 0–10.", 400, "Pick a number from 0 to 10.");
      },
    });
    expect(await planStep(r.runner, "system.updateService", call)).toEqual({
      at: "error",
      error: { message: "Replicas must be 0–10.", fix: "Pick a number from 0 to 10." },
    });
  });

  it("plan throws an ApiError without a fix, or a plain error → a generic fix", async () => {
    const r1 = runner({
      plan: async () => {
        throw new ApiError("Nope", 500);
      },
    });
    expect(await planStep(r1.runner, "a", call)).toEqual({
      at: "error",
      error: { message: "Nope", fix: "Check the values and try again." },
    });
    const r2 = runner({
      plan: async () => {
        throw "boom";
      },
    });
    expect(await planStep(r2.runner, "a", call)).toEqual({
      at: "error",
      error: { message: "Something went wrong.", fix: "Check the values and try again." },
    });
  });

  it("a role shortfall becomes blocked", async () => {
    const r = runner({ plan: async () => plan({ requiredRole: "admin" }) });
    const s = await planStep(r.runner, "a", call, "viewer");
    if (s.at !== "preview") throw new Error(`expected preview, got ${s.at}`);
    expect(s.preview.blocked).toMatch(/needs the admin role and you are viewer/);
  });

  it("no shortfall when the role reaches, or is unknown", async () => {
    const r = runner({ plan: async () => plan({ requiredRole: "editor" }) });
    for (const role of ["editor", "admin", null, undefined] as const) {
      const s = await planStep(r.runner, "a", call, role);
      if (s.at !== "preview") throw new Error("expected preview");
      expect(s.preview.blocked).toBeUndefined();
    }
  });
});

describe("toPreview", () => {
  it("the server's own blocked reason wins over a role shortfall", () => {
    const p = toPreview(plan({ blocked: "Postgres has no backups yet. Take one first.", requiredRole: "admin" }), "viewer");
    expect(p.blocked).toBe("Postgres has no backups yet. Take one first.");
  });
});

describe("applyStep", () => {
  const exec = { ...call, idempotencyKey: "k1" };

  it("execute ok → applied with the result", async () => {
    const r = runner();
    const preview = toPreview(plan());
    const s = await applyStep(r.runner, "system.updateService", exec, preview);
    expect(r.executeAction).toHaveBeenCalledWith("system.updateService", exec);
    expect(s).toEqual({ at: "applied", result: result() });
  });

  it("a blocked preview refuses apply without calling execute", async () => {
    const r = runner();
    const preview = toPreview(plan({ blocked: "Production needs approval first." }));
    const s = await applyStep(r.runner, "a", exec, preview);
    expect(r.executeAction).not.toHaveBeenCalled();
    expect(s).toEqual({ at: "error", error: { message: "Production needs approval first." }, preview });
  });

  it("a role-blocked preview refuses apply too", async () => {
    const r = runner();
    const preview = toPreview(plan({ requiredRole: "admin" }), "editor");
    const s = await applyStep(r.runner, "a", exec, preview);
    expect(r.executeAction).not.toHaveBeenCalled();
    expect(s.at).toBe("error");
  });

  it("execute ok:false → error with the summary and fix, preview kept", async () => {
    const r = runner({ execute: async () => result({ ok: false, summary: "Could not scale api", error: "Lower the replicas." }) });
    const preview = toPreview(plan());
    expect(await applyStep(r.runner, "a", exec, preview)).toEqual({
      at: "error",
      error: { message: "Could not scale api", fix: "Lower the replicas." },
      preview,
    });
  });

  it("execute ok:false without an error → a default fix", async () => {
    const r = runner({ execute: async () => result({ ok: false, summary: "Refused" }) });
    const preview = toPreview(plan());
    const s = await applyStep(r.runner, "a", exec, preview);
    expect(s).toEqual({ at: "error", error: { message: "Refused", fix: "Adjust the change and try again." }, preview });
  });

  it("execute throws → error with preview kept", async () => {
    const r = runner({
      execute: async () => {
        throw new ApiError("Conflict", 409, "Reload and try again.");
      },
    });
    const preview = toPreview(plan());
    expect(await applyStep(r.runner, "a", exec, preview)).toEqual({
      at: "error",
      error: { message: "Conflict", fix: "Reload and try again." },
      preview,
    });
  });
});

describe("toStagedError", () => {
  it("keeps a plain Error's message", () => {
    expect(toStagedError(new Error("offline"))).toEqual({ message: "offline", fix: "Check the values and try again." });
  });
});

describe("stagedIdempotencyKey", () => {
  const intent = { input: { serviceId: "api", replicas: 3 }, scope: { environmentId: "staging" } };
  const base = { version: 1, services: [{ id: "api", replicas: 1 }] };

  it("is stable for the same input and base, whatever the key order", () => {
    const a = stagedIdempotencyKey("system.updateService", intent, base);
    const b = stagedIdempotencyKey(
      "system.updateService",
      { scope: { environmentId: "staging" }, input: { replicas: 3, serviceId: "api" } },
      { services: [{ replicas: 1, id: "api" }], version: 1 }
    );
    expect(a).toBe(b);
    expect(a).toMatch(/^system\.updateService-[0-9a-z]+$/);
  });

  it("ignores undefined fields", () => {
    expect(stagedIdempotencyKey("a", { input: { x: 1, y: undefined } }, base)).toBe(
      stagedIdempotencyKey("a", { input: { x: 1 } }, base)
    );
  });

  it("changes when the base moves", () => {
    const moved = { version: 1, services: [{ id: "api", replicas: 2 }] };
    expect(stagedIdempotencyKey("a", intent, base)).not.toBe(stagedIdempotencyKey("a", intent, moved));
  });

  it("changes with the input and with the action", () => {
    const k = stagedIdempotencyKey("a", intent, base);
    expect(stagedIdempotencyKey("a", { ...intent, input: { serviceId: "api", replicas: 4 } }, base)).not.toBe(k);
    expect(stagedIdempotencyKey("b", intent, base)).not.toBe(k);
  });

  it("array order matters", () => {
    expect(stagedIdempotencyKey("a", [1, 2])).not.toBe(stagedIdempotencyKey("a", [2, 1]));
  });
});
