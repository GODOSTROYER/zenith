import { describe, expect, it } from "vitest";
import { buildProjectHref } from "@/components/shell/use-project-href";

describe("buildProjectHref", () => {
  it("links to the canvas, or a view, of the project", () => {
    expect(buildProjectHref("atlas")).toBe("/p/atlas");
    expect(buildProjectHref("atlas", "")).toBe("/p/atlas");
    expect(buildProjectHref("atlas", "deploys")).toBe("/p/atlas/deploys");
  });

  it("puts the environment first, then the params", () => {
    expect(buildProjectHref("atlas", "", { panel: "service", service: "api" }, "prod")).toBe(
      "/p/atlas?env=prod&panel=service&service=api"
    );
    expect(buildProjectHref("atlas", "logs", undefined, "dev")).toBe("/p/atlas/logs?env=dev");
  });

  it("drops params that are undefined or empty", () => {
    expect(buildProjectHref("atlas", "", { panel: "gimbal", ask: undefined, context: "" }, "prod")).toBe(
      "/p/atlas?env=prod&panel=gimbal"
    );
    expect(buildProjectHref("atlas", "logs", { q: "" })).toBe("/p/atlas/logs");
    expect(buildProjectHref("atlas", "logs", undefined, "")).toBe("/p/atlas/logs");
  });

  it("lets params.env override the current environment, or drop it", () => {
    expect(buildProjectHref("atlas", "", { env: "staging", panel: "review" }, "prod")).toBe(
      "/p/atlas?env=staging&panel=review"
    );
    expect(buildProjectHref("atlas", "", { env: undefined, panel: "review" }, "prod")).toBe("/p/atlas?panel=review");
  });

  it("encodes the slug and the values", () => {
    expect(buildProjectHref("a b/c", "deploys", { ask: "why & how?" }, "env 1")).toBe(
      "/p/a%20b%2Fc/deploys?env=env+1&ask=why+%26+how%3F"
    );
  });
});
