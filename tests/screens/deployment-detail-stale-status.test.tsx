// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Deployment, Revision } from "@/lib/domain/types";

const stream = vi.hoisted(() => ({urls:[] as (string|null)[],onDone:undefined as (()=>void)|undefined,actor:"a",after:vi.fn(), onEvent: undefined as undefined | ((type: string, data: unknown) => void) }));

vi.mock("@/lib/client/api", () => ({
  // The impact card reads this run's revision. Keep that read offline while the event stream advances.
  useJson: (url: string | null) => ({
    data: url === "/api/revisions/rev" ? { revision } : undefined,
    loading: false,
    refresh: () => {},
  }),
  useEventStream: (url: string|null, _types: string[], onEvent: (type: string, data: unknown) => void,onDone?:()=>void) => {
    stream.urls.push(url);stream.onDone=onDone;
    stream.onEvent = onEvent;
    return { connected: true };
  },
}));
vi.mock("next/link", () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock("@/components/shell/shell-context", () => ({ useShell: () => ({boot:{workspace:{id:"w"},role:"admin",user:{id:stream.actor},auth:{configured:true},connections:[]}}) }));
vi.mock("@/components/shell/project-context",async orig=>({...await orig<typeof import("@/components/shell/project-context")>(),
  useProjectDataOptional:()=>({project:{id:"p",workspaceId:"w",slug:"atlas"},selectedEnvId:"env",environments:[{id:"env",projectId:"p"}]})}));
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
  stream.urls=[];stream.actor="a";stream.after.mockReset();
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
      projectId="p" slug="atlas" revisionNumbers={new Map([["rev", 3]])} onChanged={stream.after} />
  ));
}
const emit = (type: string, data: Record<string, unknown>) => act(() => stream.onEvent?.(type, { deploymentId: "dep-4", ...data }));

it("does not rewind a succeeded deployment when the replayed log ends with a stale verifying status", () => {
  render(succeeded);
  expect(stream.urls.every(u=>u===null)).toBe(true);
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

it("remounts even for same-revision retries and rejects old callbacks after actor change",()=>{
  const active:Deployment={...succeeded,status:"applying"};render(active);
  const old=stream.onEvent,done=stream.onDone;
  render({...active,id:"dep-5"});act(()=>old?.("status",{type:"status",deploymentId:"dep-4",seq:6,status:"succeeded"}));
  act(()=>done?.());expect(host.textContent).toContain("Applying");expect(stream.after).not.toHaveBeenCalled();
  const formerActor=stream.onEvent,formerDone=stream.onDone;stream.actor="b";render({...active,id:"dep-5"});
  act(()=>formerActor?.("status",{type:"status",deploymentId:"dep-5",seq:7,status:"failed"}));act(()=>formerDone?.());
  expect(host.textContent).toContain("Applying");expect(stream.after).not.toHaveBeenCalled();
});
it("cannot subscribe to a foreign or invalid attempt record even on direct render",()=>{
  render({...succeeded,projectId:"foreign"});expect(stream.urls).toEqual([]);expect(host.textContent).toContain("unavailable");
});

it("unmounts ordinary live history on an explicit snapshot and discards its pending status and replay callbacks",()=>{
  const ordinary:Deployment={...succeeded,status:"applying",executor:"workflow",operationId:"op-native"};
  render(ordinary);
  const prevEvent=stream.onEvent,prevDone=stream.onDone;
  expect(stream.urls.some(url=>url?.endsWith("/dep-4/events"))).toBe(true);
  const calls=stream.urls.length;
  render({...ordinary,executionProtocol:"explicit-v1",changeSummary:"unverified status"});
  expect(host.querySelector('[aria-label="AWS release record"]')).not.toBeNull();
  expect(stream.urls).toHaveLength(calls);
  act(()=>prevEvent?.("status",{type:"status",deploymentId:"dep-4",seq:99,status:"succeeded"}));
  act(()=>prevDone?.());
  expect(host.textContent).not.toMatch(/succeeded|cancel deployment|unverified status/i);
  expect(stream.after).not.toHaveBeenCalled();
});
