import {afterEach,describe,expect,it,vi} from "vitest";
import {act,type AnchorHTMLAttributes} from "react";
import {createRoot,type Root} from "react-dom/client";
import {ProjectsHome} from "@/app/(product)/overview/projects-home";
import {emptyManifest} from "@/lib/domain/types";
import type {HomeProject} from "@/lib/view/workspace-home-model";

vi.mock("@/components/shell/shell-context",async orig=>({...await orig<typeof import("@/components/shell/shell-context")>(),useShellOptional:()=>({loading:false,boot:{role:"admin",auth:{configured:true},workspace:{id:"studio"},user:{id:"alex"},projects:[]}})}));
vi.mock("next/link",()=>({default:(p:AnchorHTMLAttributes<HTMLAnchorElement>)=><a {...p}/>}));

// jsdom runs inside Node, so it would otherwise tolerate the Node-only
// manifest expansion code that fails in a browser bundle.
vi.mock("@/lib/cost/estimate", () => {
  throw new Error("Project cards must consume estimates, not import the server estimator.");
});
const project=(id:string,name:string):HomeProject=>({id,name,slug:name.toLowerCase(),status:"empty",hosting:null,nodeCount:0,monthlyUsd:0,simulatedUsd:0,basis:"none",workingUsd:0,graph:emptyManifest(),billedSeparately:[],environments:[]});
let root:Root|undefined,host:HTMLDivElement|undefined;
function render(projects=[project("a","Atlas"),project("b","Kepler")]){
 host=document.createElement("div");document.body.append(host);root=createRoot(host);
 act(()=>root!.render(<ProjectsHome expectedWorkspaceId="studio" expectedPrincipalId="alex" projects={projects} recent={[]} fallbackLabels={[]}/>));
 return host;
}
afterEach(()=>{act(()=>root?.unmount());host?.remove();localStorage.clear();});
describe("redesigned project home",()=>{
 it("displays the server-supplied estimate in both views without running server pricing",()=>{
  const container = render([{...project("a","Atlas"),status:"online",basis:"deployed",monthlyUsd:37,nodeCount:1}]);
  expect(container.textContent).toContain("est. $37/mo");
  const mode=[...container.querySelectorAll("button")].find(b=>b.textContent?.trim()==="List"||b.getAttribute("aria-label")==="List")!;
  act(()=>mode.click());
  expect(container.textContent).toContain("est. $37/mo");
 });
 it("offers separate, keyboard-accessible project and first-service links",()=>{
  const container=render();
  expect(container.querySelector("a a")).toBeNull();
  expect(container.querySelector("a[href='/p/atlas']")).toBeTruthy();
  expect(container.querySelector("a[href='/p/atlas/setup']")).toBeTruthy();
  expect(container.querySelector("[data-tour='new-project']")?.getAttribute("href")).toBe("/projects/new");
 });
 it("filters immediately, explains empty results and clears the search",()=>{
  const container=render();const input=container.querySelector("input")!;
  const type=(v:string)=>act(()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,v);input.dispatchEvent(new Event("input",{bubbles:true}));});
  type("kepl");expect(container.querySelector("a[href='/p/kepler']")).toBeTruthy();expect(container.querySelector("a[href='/p/atlas']")).toBeNull();
  type("nope");expect(container.textContent).toContain("No projects match");
  const clear=[...container.querySelectorAll("button")].find(b=>b.textContent?.trim()==="Clear")!;
  act(()=>clear.click());expect(container.querySelector("a[href='/p/atlas']")).toBeTruthy();
 });
 it("remembers list mode and links an empty list row to setup",()=>{
  const container=render();
  const mode=[...container.querySelectorAll("button")].find(b=>b.textContent?.trim()==="List"||b.getAttribute("aria-label")==="List")!;
  act(()=>mode.click());
  expect(localStorage.getItem("zenith-projects-view")).toBe("list");
  expect(container.querySelector("a[href='/p/atlas/setup']")).toBeTruthy();
 });
});
