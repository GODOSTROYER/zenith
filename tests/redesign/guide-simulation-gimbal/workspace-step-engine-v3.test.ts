import { describe, expect, it } from "vitest";
import { TOURS, tourForWorkspaceEntry } from "@/components/guide/content/tours";
import { advance, stepView, tourToOffer } from "@/components/guide/guide-engine";
import { defaultGuideState, patchGuideState } from "@/components/guide/guide-storage";
import type { TourDefinition } from "@/components/guide/types";

const base = TOURS.find(t=>t.id==="workspace")!;
const both = new Set(["first-github-import","workspace-usage","workspace-settings"]);
const exact = tourForWorkspaceEntry(base,both)!;

describe("opt-in workspace guide and effective steps",()=>{
  it.each(["admin","editor","viewer"] as const)("does not start on entry: %s, even when the person's guide is in progress",role=>{
    for (const count of [0,3]) for (const key of ["workspace","projects","access"] as const) {
      const state=patchGuideState(defaultGuideState(),key,{status:"in_progress",step:1});
      expect(tourToOffer({pathname:"/overview",facts:{role,projectCount:count},state,tours:TOURS})).toBeNull();
    }
  });
  it("names only actual available destinations, with an unambiguous final action",()=>{
    expect(stepView(exact,0,k=>both.has(k))).toMatchObject({current:1,total:3,primaryLabel:"Next: Usage",skipLabel:"Skip tour"});
    const withoutUsage=(v:string)=>both.has(v)&&v!=="workspace-usage";
    expect(stepView(exact,0,withoutUsage)).toMatchObject({total:2,primaryLabel:"Next: Settings"});
    const end=advance(exact,0,withoutUsage);expect(end).toBe(2);
    expect(stepView(exact,end as number,withoutUsage)).toMatchObject({current:2,total:2,last:true,primaryLabel:"Got it"});
    const only=(v:string)=>v==="first-github-import";
    expect(stepView(exact,0,only)).toMatchObject({current:1,total:1,last:true,primaryLabel:"Got it",skipLabel:undefined});
    expect(advance(exact,0,only)).toBe("done");
    expect(tourForWorkspaceEntry(base,new Set(["workspace-usage"]))).toBeUndefined();
  });
  it("counts a semantic target once even when a repeated definition references it later",()=>{
    const faulty:TourDefinition={...exact,steps:[exact.steps[0],exact.steps[0],exact.steps[1],exact.steps[2],exact.steps[1]]};
    expect(stepView(faulty,0,k=>both.has(k))).toMatchObject({total:3,current:1});
    expect(advance(faulty,0,k=>both.has(k))).toBe(2);
    expect(stepView(faulty,2,k=>both.has(k))).toMatchObject({current:2,primaryLabel:"Next: Settings"});
    expect(advance(faulty,3,k=>both.has(k))).toBe("done");
  });
});
