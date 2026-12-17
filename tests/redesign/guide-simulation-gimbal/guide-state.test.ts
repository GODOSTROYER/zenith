import {describe,it,expect} from "vitest";
import {advance,stepView,workspaceTourFor,tipToShow,withoutGuideParams,tourToOffer} from "@/components/guide/guide-engine";
import {parseGuideState,patchGuideState,serializeGuideState,defaultGuideState,tourStorageKey} from "@/components/guide/guide-storage";
import {TOURS} from "@/components/guide/content/tours";
import {TIPS} from "@/components/guide/content/tips";
describe("Opt-in guide routing and persistence",()=>{
 it("uses different offers for an empty workspace, populated workspace and view-only newcomer",()=>{
   expect(workspaceTourFor({role:"viewer",projectCount:0})).toBe("access");expect(workspaceTourFor({role:"admin",projectCount:0})).toBe("workspace");expect(workspaceTourFor({role:"viewer",projectCount:2})).toBe("projects");});
 it("skips missing DOM anchors, counts mounted steps, and has a real last action",()=>{
   const tour=TOURS.find(t=>t.id==="canvas")!, available=(id:string)=>["gimbal-pill","env-pill"].includes(id);
   expect(stepView(tour,0,available)).toMatchObject({index:1,current:1,total:2,last:false});expect(advance(tour,1,available)).toBe(3);
   expect(stepView(tour,3,available)?.primaryLabel).toBe("Done");expect(advance(tour,3,available)).toBe("done");
 });
 it("does not offer a skipped walk-through or an already acknowledged tip on reload",()=>{
   let state=patchGuideState(defaultGuideState(),"workspace",{status:"skipped"});
   state=patchGuideState(state,"tips",{dismissed:["new-project-name"]});const loaded=parseGuideState(serializeGuideState(state));
   expect(tourToOffer({pathname:"/overview",facts:{role:"admin",projectCount:0},state:loaded,tours:TOURS})).toBeNull();
   expect(tipToShow({pathname:"/projects/new",tips:TIPS,state:loaded,hasAnchor:()=>true})).toBeNull();
 });
 it("isolates preferences and preserves unrelated env and panel parameters",()=>{
   expect(tourStorageKey("a","b")).not.toBe(tourStorageKey("b","a"));expect(parseGuideState("broken").canvas.status).toBe("not_started");
   expect(withoutGuideParams("/p/a",new URLSearchParams("env=e&panel=review&explain=1"),["explain"])).toBe("/p/a?env=e&panel=review");
 });
});
