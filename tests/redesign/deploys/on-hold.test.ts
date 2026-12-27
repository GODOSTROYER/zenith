/** A reserved deployment that has not started says so, and never looks busy. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RevisionCard } from "@/app/(product)/p/[slug]/deploys/revision-card";
import { deploymentBadge } from "@/app/(product)/p/[slug]/deploys/status";
import type { Deployment } from "@/lib/domain/types";
import { setupDeployView } from "@/lib/view/setup-deploy";

const deployment = (over: Partial<Deployment> = {}): Deployment => ({ id: "d", projectId: "p", environmentId: "e", revisionId: "r", status: "planning", executor: "workflow", steps: [], outputs: [],
  changeSummary: "1 added", estCostDeltaUsd: 0, actor: { type: "user", id: "u", name: "U" }, createdAt: "2026-12-20T08:00:00.000Z", ...over });
const held = deployment({ guidedReviewHeld: true });
const view = (d: Deployment) => setupDeployView({ deployment: d, projectId: "p", environment: { id: "e", name: "beta" }, revisionNumber: 1, provider: "aws" });
const card = (d: Deployment) => renderToStaticMarkup(createElement(RevisionCard, { deployment: d, revisionNumber: 1, message: "m", selected: false, liveRelease: false, onSelect: () => undefined }));

describe("a held deployment", () => {
  it("is On hold in the deploys screen, without a running dot", () => {
    expect(deploymentBadge(held, false)).toEqual({ tone: "idle", label: "On hold" });
    expect(card(held)).toContain("Revision 1, On hold");
    expect(card(held)).not.toMatch(/Planning|animate-spin/);
  });
  it("is On hold on the first-deploy screen, and says that nothing started", () => {
    expect(view(held)).toMatchObject({ title: "Deployment on hold", status: { word: "On hold", tone: "idle", moving: false } });
    expect(view(held).subtitle).toMatch(/reserved for Beta. Nothing has started yet/);
  });
  it("control: once it starts, or while it waits for approval, it reads as before", () => {
    expect(deploymentBadge(deployment(), false)).toEqual({ tone: "running", label: "Planning" });
    expect(card(deployment())).toMatch(/animate-spin/);
    expect(view(deployment()).status).toEqual({ word: "Deploying", tone: "running", moving: true });
    const waiting = deployment({ guidedReviewHeld: true, status: "awaiting_approval" });
    expect(deploymentBadge(waiting, false).label).toBe("Awaiting approval");
    expect(view(waiting).status.word).toBe("Waiting for approval");
    expect(deploymentBadge(deployment({ guidedReviewHeld: true, status: "cancelled" }), false).label).toBe("Stopped");
  });
});
