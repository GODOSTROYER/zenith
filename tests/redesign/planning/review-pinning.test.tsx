import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import ServiceSetup from "@/components/panels/service-setup";
import ReviewChanges from "@/components/panels/review";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const state = vi.hoisted(() => ({
  hash: "draft-a", env: "env-a", revision: "rev-a",
  seen: vi.fn(), close: vi.fn(), open: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/canvas/use-panel-route", () => ({ usePanelRoute: () => ({ open: state.open, set: vi.fn() }) }));
vi.mock("@/components/shell/shell-context", () => ({ useShellOptional: () => ({ boot: { role:"editor", connections:[] } }) }));
vi.mock("@/components/shell/project-context", () => ({ useProjectData: () => {
  const env = { id:state.env, name:state.env, deployedRevisionId:state.revision, class:"staging", region:"us-east-1" };
  return { manifestHash:state.hash, selectedEnv:env, selectedEnvId:state.env, environments:[env],
    project:{id:"atlas", name:"Atlas", slug:"atlas", workingManifest:{ services:[],resources:[],routes:[],bindings:[] }},
    changesets:{[state.env]:{items:[{nodeId:"api",op:"update",nodeType:"service",explanation:"Change API"}],
      warnings:[],projectedMonthlyUsd:10,totalCostDeltaUsd:1}},
  };
} }));
vi.mock("@/lib/client/planning-estimates", () => ({ useCatalogPrices: () => ({ data: [], loading:false }) }));
vi.mock("@/components/screens/use-stub", () => ({ useStubAction: () => ({}), useStubRead: () => ({}) }));
vi.mock("@/components/deploy/changes-review", () => ({ ChangesReview: () => null }));
vi.mock("@/components/screens/action-confirm", () => ({
  ActionConfirm: ({ input, scope }: { input: unknown; scope: unknown }) =>
    <button onClick={()=>state.seen(input,scope)}>Confirm template snapshot</button>,
}));
vi.mock("@/components/inspector/plan-first", () => ({
  PlanFirst: ({ input, scope }: { input: unknown; scope: unknown }) =>
    <button onClick={()=>state.seen(input,scope)}>Confirm discard snapshot</button>,
}));

let host: HTMLElement;
let root: Root;
const props = { params:{item:"template-worker-queue"}, close:state.close };
function render(element: React.ReactElement) { act(()=>root.render(element)); }
function button(name: string) {
  const match = [...host.querySelectorAll("button")].find(b=>b.textContent?.trim() === name);
  expect(match).toBeDefined();
  return match!;
}
beforeEach(()=>{
  host=document.createElement("div");
  document.body.append(host);
  root=createRoot(host);
  Object.assign(state,{hash:"draft-a",env:"env-a",revision:"rev-a"});
});
afterEach(()=>{ act(()=>root.unmount()); host.remove(); vi.clearAllMocks(); });

describe("dashboard reviews never confirm newer values after a live refresh", () => {
  it("freezes the template image, manifest hash and environment scope when review opens", () => {
    render(<ServiceSetup {...props} />);
    const field=host.querySelector("input")!;
    act(()=>{
      const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!;
      set.call(field,"registry.example.test/workers/correct:1");
      field.dispatchEvent(new Event("input",{bubbles:true}));
    });
    expect(button("Review template").disabled).toBe(false);
    act(()=>button("Review template").click());

    Object.assign(state,{hash:"draft-b",env:"env-b",revision:"rev-b"});
    render(<ServiceSetup {...props} />);
    act(()=>button("Confirm template snapshot").click());
    expect(state.seen).toHaveBeenCalledWith({operation:"catalog-template",projectId:"atlas",environmentId:"env-a",
      expectedHash:"draft-a",template:"template-worker-queue",image:"registry.example.test/workers/correct:1"},
    {projectId:"atlas",environmentId:"env-a"});
  });

  it("freezes the exact discarded working copy and deployed revision across a refresh", () => {
    render(<ReviewChanges params={{}} close={state.close} />);
    act(()=>button("Discard").click());
    Object.assign(state,{hash:"draft-b",env:"env-b",revision:"rev-b"});
    render(<ReviewChanges params={{}} close={state.close} />);
    act(()=>button("Confirm discard snapshot").click());
    expect(state.seen).toHaveBeenCalledWith({operation:"discard",projectId:"atlas",environmentId:"env-a",
      expectedHash:"draft-a",expectedRevisionId:"rev-a"},{projectId:"atlas",environmentId:"env-a"});
  });
});
