// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Deployment, Revision } from "@/lib/domain/types";

const stream = vi.hoisted(() => ({ onEvent: undefined as undefined | ((type: string, data: unknown) => void) }));

vi.mock("@/lib/client/api", () => ({
  // The impact card reads this run's revision. Keep that read offline while the event stream advances.
  useJson: (url: string | null) => ({
    data: url === "/api/revisions/rev" ? { revision } : undefined,
    loading: false,
    refresh: () => {},
  }),
  useEventStream: (_url: string, _types: string[], onEvent: (type: string, data: unknown) => void) => {
    stream.onEvent = onEvent;
    return { connected: true };
  },
}));
vi.mock("next/link", () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock("@/components/shell/shell-context", () => ({ useShell: () => ({ boot: undefined }) }));
vi.mock("@/components/deploy/caller-role", () => ({ useRequiredRole: () => ({ known: true, role: "admin" }), roleAllows: () => true, roleReason: () => "" }));
vi.mock("@/components/deploy/operation-review", () => ({ useOperationApprovalRoute: () => ({ kind: "none" }) }));
vi.mock("@/components/screens/connected-detail", () => ({ ConnectedDetail: () => null }));
vi.mock("@/components/screens/shared", () => ({ ActionConfirm: () => null, ErrorNote: () => null }));
vi.mock("@/components/ui/log-viewer", () => ({ LogViewer: () => null }));
vi.mock("@/components/ui/time-ago", () => ({ TimeAgo: () => null }));

import { DeploymentDetail } from "@/app/(product)/p/[slug]/deploys/deployment-detail";

const succeeded: Deployment = {
  id: "dep-4", projectId: "p", environmentId: "env", revisionId: "rev", status: "succeeded",
  steps: [{ id: "s3", seq: 3, phase: "verify", title: "Verify health", targetId: "web", status: "done" }],
  outputs: [], changeSummary: "Retry", estCostDeltaUsd: 0,
  actor: { id: "u", type: "user", name: "You" }, createdAt: "2026-12-06T12:53:12Z",
};
const revision: Revision = {
  id: succeeded.revisionId, projectId: succeeded.projectId, number: 3,
  manifest: { version: 1, services: [], resources: [], routes: [], bindings: [] },
  message: "Retry", author: succeeded.actor, createdAt: succeeded.createdAt,
};

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  stream.onEvent = undefined;
  vi.unstubAllGlobals();
});

function render(snapshot: Deployment) {
  act(() => root.render(
    <DeploymentDetail snapshot={snapshot} envName="staging" isProd={false} environmentId="env" connectionId="c"
      projectId="p" slug="atlas" revisionNumbers={new Map([["rev", 3]])} onChanged={() => {}} />
  ));
}
const emit = (type: string, data: Record<string, unknown>) => act(() => stream.onEvent?.(type, { deploymentId: "dep-4", ...data }));

it("does not rewind a succeeded deployment when the replayed log ends with a stale verifying status", () => {
  render(succeeded);
  emit("status", { type: "status", seq: 4, status: "verifying" });
  emit("status", { type: "status", seq: 5, status: "succeeded" });
  emit("status", { type: "status", seq: 6, status: "verifying" });
  emit("step", { type: "step", seq: 7, stepId: "s3", status: "running" });
  expect(host.textContent).toContain("Succeeded");
  expect(host.textContent).not.toContain("Verifying");
  expect(host.textContent).not.toContain("Cancel deployment");
});

it("still follows a live deployment forward to its terminal status", () => {
  render({ ...succeeded, status: "applying", steps: [{ ...succeeded.steps[0], status: "pending" }] });
  emit("status", { type: "status", seq: 1, status: "verifying" });
  emit("step", { type: "step", seq: 2, stepId: "s3", status: "running" });
  expect(host.textContent).toContain("Verifying");
  emit("step", { type: "step", seq: 3, stepId: "s3", status: "done" });
  emit("status", { type: "status", seq: 4, status: "succeeded" });
  expect(host.textContent).toContain("Succeeded");
});
