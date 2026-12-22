/** @vitest-environment jsdom */
import {beforeEach,expect,it,vi} from "vitest";
import {mount,rerender,text} from "../../screens/platform/render";
import {EnvironmentSwitcher} from "@/components/shell/environment-pill";
import {useLiveTargets,liveTargetsOf,runningDeploymentFor} from "@/components/canvas/use-live-targets";
import type {Deployment} from "@/lib/domain/types";
import type {RunReadEnvelope} from "@/lib/view/history-attempt-scope";
const s=vi.hoisted(()=>({ws:"w",actor:"actor",role:"editor",projectWs:"w",rowList:[] as Deployment[],writer:"d" as string|undefined,envProject:"p",
 data:undefined as RunReadEnvelope|undefined,error:undefined as object|undefined,reads:[] as {url:string|null;ms:number}[]}));
const env=()=>({id:"e",projectId:s.envProject,name:"Staging",class:"staging",activeDeploymentId:s.writer});
const ctx=()=>({project:{id:"p",workspaceId:s.projectWs},deployments:s.rowList,selectedEnv:env(),environments:[env()],selectedEnvId:"e",setSelectedEnv:vi.fn(),changesets:{}});
const shell=()=>({boot:{workspace:{id:s.ws},role:s.role,user:{id:s.actor},connections:[],providers:[]}});
vi.mock("@/components/shell/project-context",async orig=>({...await orig<typeof import("@/components/shell/project-context")>(),useProjectData:()=>ctx(),useProjectDataOptional:()=>ctx()}));
vi.mock("@/components/shell/shell-context",async orig=>({...await orig<typeof import("@/components/shell/shell-context")>(),useShell:()=>shell(),useShellOptional:()=>shell()}));
vi.mock("next/navigation",()=>({usePathname:()=>"/p/studio",useSearchParams:()=>new URLSearchParams()}));
vi.mock("next/link",()=>({default:({children,...rest}:React.ComponentProps<"a">)=><a {...rest}>{children}</a>}));
vi.mock("@/lib/client/api",async orig=>({...await orig<typeof import("@/lib/client/api")>(), useJson:(url:string|null,ms:number)=>{s.reads.push({url,ms});return {data:s.data,error:s.error};}}));
const base:Deployment={id:"d",projectId:"p",environmentId:"e",revisionId:"r3",status:"applying",createdAt:"2026-12-18T13:00:00Z",steps:[{id:"step",seq:0,phase:"provision",status:"running",targetId:"api",title:"Fixture"}],outputs:[],changeSummary:"",actor:{type:"user",id:"actor",name:"Fixture"},estCostDeltaUsd:0};
const held:Deployment={...base,guidedReviewHeld:true,executor:"workflow",status:"planning",steps:[]};
const scope={workspaceId:"w",projectId:"p",environmentId:"e",deploymentId:"d"};
function Surface(){const ids=useLiveTargets();return <><EnvironmentSwitcher onClose={()=>{}}/><output aria-label="Canvas targets">{ids.join(",")}</output></>;}
beforeEach(()=>Object.assign(s,{ws:"w",actor:"actor",role:"editor",projectWs:"w",envProject:"p",writer:"d",rowList:[base],data:undefined,error:undefined,reads:[]}));
it("the exact hold is visible without a canvas poll or pulse; another eligible-looking active row cannot replace its writer",()=>{
 s.rowList=[held,{...base,id:"unrelated"}];const h=mount(<Surface/>);
 expect(text(h)).toContain("Held locally");expect(text(h)).not.toContain("Deploying");expect(text(h.querySelector("output")!)).toBe("");
 expect(s.reads.every(r=>r.url===null&&r.ms===0)).toBe(true);
 expect(liveTargetsOf({...held,steps:base.steps})).toEqual([]);
});
it("a real ordinary active run retains canvas polling and named progress; wrong environment, project, account, duplicates or missing writer never imply a runner",()=>{
 const h=mount(<Surface/>);expect(text(h)).toContain("Deploying");expect(text(h.querySelector("output")!)).toBe("api");
 expect(s.reads.at(-1)).toEqual({url:"/api/deployments/d?workspace=w&principal=actor&project=p&env=e",ms:1500});
 const candidates=[{...base,environmentId:"foreign"},{...base,projectId:"foreign"},{...base,id:"unrelated"}];
 for(const row of candidates){
  s.rowList=[row];rerender(h,<Surface/>);expect(text(h)).toContain("Status unconfirmed");expect(text(h.querySelector("output")!)).toBe("");expect(s.reads.at(-1)).toEqual({url:null,ms:0});
 }
 s.rowList=[held,{...base,projectId:"p2"}];rerender(h,<Surface/>);expect(text(h)).toContain("Status unconfirmed");expect(s.reads.at(-1)?.url).toBeNull();
 s.rowList=[base];s.projectWs="other";rerender(h,<Surface/>);expect(text(h)).toContain("Status unconfirmed");expect(s.reads.at(-1)?.url).toBeNull();
 s.projectWs="w";s.envProject="other";rerender(h,<Surface/>);expect(text(h)).toContain("Status unconfirmed");expect(s.reads.at(-1)?.url).toBeNull();
});
it("checks the stored detail response scope and immutable identity before using node names; a confirmed held detail fences stale bootstrap from further polling",()=>{
 const h=mount(<Surface/>);const foreign={...base,steps:[{...base.steps[0],targetId:"other-customer-node"}]};
 s.data={scope:{...scope,workspaceId:"other-ws"},deployment:foreign};rerender(h,<Surface/>);expect(text(h.querySelector("output")!)).toBe("");
 s.data={scope,deployment:{...foreign,revisionId:"different"}};rerender(h,<Surface/>);expect(text(h.querySelector("output")!)).toBe("");
 s.data={scope,deployment:base};rerender(h,<Surface/>);expect(text(h.querySelector("output")!)).toBe("api");
 s.data={scope,deployment:held};rerender(h,<Surface/>);expect(text(h.querySelector("output")!)).toBe("");expect(s.reads.at(-1)).toEqual({url:null,ms:0});
 s.data=undefined;rerender(h,<Surface/>);expect(s.reads.at(-1)?.url).toBeNull();
});
it("when there is no writer, a newer hold never sends users to an older similarly named active service",()=>{
 const older={...base,id:"old",createdAt:"2026-12-17T10:00:00Z"};
 expect(runningDeploymentFor([older,held],"e",undefined,"p")).toBeUndefined();
 expect(runningDeploymentFor([older],"e",undefined,"p")?.id).toBe("old");
 expect(runningDeploymentFor([older,{...base,projectId:"other"}],"e")).toBeUndefined();
});
