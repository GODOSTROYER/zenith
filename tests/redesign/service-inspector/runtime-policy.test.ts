import { describe, expect, it } from "vitest";
import { sandboxRehearsalBlock, serviceRuntimeFacts } from "@/lib/view/runtime-policy";
import {
  advanceRuntimeRehearsal, cancelRuntimeRehearsal, runtimeRehearsalView, startRuntimeRehearsal,
} from "@/lib/view/runtime-rehearsal";

const environment = { projectId: "p", class: "staging", connectionId: "c" } as const;
const connected = { id: "c", provider: "sandbox" } as const;
const planTarget = { provider: "aws", region: "test", selectedAt: "2026-12-17" };

describe("offline runtime admission", () => {
  it("admits only a scoped nonproduction built-in Sandbox connection", () => {
    expect(sandboxRehearsalBlock("p",environment,connected)).toBeUndefined();
    expect(sandboxRehearsalBlock("foreign",environment,connected)).toContain("this project");
    expect(sandboxRehearsalBlock("p",{...environment,class:"production"},connected)).toContain("Production");
    expect(sandboxRehearsalBlock("p",undefined,connected)).toBeTruthy();
    expect(sandboxRehearsalBlock("p",environment,undefined)).toBeTruthy();
    expect(sandboxRehearsalBlock("p",environment,{...connected,id:"other"})).toBeTruthy();
    expect(sandboxRehearsalBlock("p",environment,{...connected,provider:"aws"})).toBeTruthy();
    expect(sandboxRehearsalBlock("p",{...environment,target:planTarget},connected)).toBeTruthy();
    expect(sandboxRehearsalBlock("p",environment,connected,["sandbox","kubernetes"])).toBeTruthy();
  });

  it("shows fixed draft capacity, not measured capacity or available autoscaling", () => {
    const facts = serviceRuntimeFacts({ id:"svc", kind:"web", ownership:"managed", replicas:2 }, {routes:[],bindings:[]});
    expect(facts.configuredReplicas).toBe(2);
    expect(facts.capacityLabel).toMatch(/draft/);
    expect(facts.autoscalingDetail).toMatch(/unavailable/);
    expect(facts.visibilityDetail).toMatch(/not a test of network exposure/);
    expect(facts.visibilityLabel).toMatch(/no HTTP route/i);
  });

  it("shows a real declared route without calling it live, and does not count an internal service edge as a route", () => {
    const service = { id:"svc", kind:"web", ownership:"referenced", replicas:3 } as const;
    const route = { from:"r", to:"svc", capability:"http" } as const;
    const internal = { from:"app", to:"svc", capability:"http" } as const;
    expect(serviceRuntimeFacts(service,{routes:[{id:"r"}],bindings:[internal]}).routeConfigured).toBe(false);
    const configured = serviceRuntimeFacts(service,{routes:[{id:"r"}],bindings:[internal,route]});
    expect(configured.visibilityLabel).toBe("HTTP route configured");
    expect(configured.configuredReplicas).toBeNull();
  });
});

describe("offline runtime rehearsal state", () => {
  it.each(["restart","health","binding","database"] as const)("%s shows separate fixture success, failure and cancellation", kind => {
    const passed = [0,0,0].reduce(run => advanceRuntimeRehearsal(run),startRuntimeRehearsal(kind,"pass"));
    const failed = [0,0,0].reduce(run => advanceRuntimeRehearsal(run),startRuntimeRehearsal(kind,"fail"));
    const cancelled = cancelRuntimeRehearsal(advanceRuntimeRehearsal(startRuntimeRehearsal(kind,"pass")));
    expect(passed.status).toBe("passed");
    expect(failed.status).toBe("failed");
    expect(cancelled.status).toBe("cancelled");
    expect(runtimeRehearsalView(cancelled).steps.map(step=>step.status)).toEqual(["Complete","Not run","Not run"]);
    expect(runtimeRehearsalView(passed).outcome).toContain("does not verify");
    expect(advanceRuntimeRehearsal(cancelled)).toBe(cancelled);
    expect(cancelRuntimeRehearsal(passed)).toBe(passed);
  });
});
