/** @vitest-environment jsdom */
import {beforeEach,expect,it,vi} from "vitest";
import {useRunningSystem} from "@/lib/client/project-views-running";
import {mount,rerender,text} from "../../screens/platform/render";
const ctx=vi.hoisted(()=>({urls:[] as string[],workspace:"workspace",project:"project",revisionProject:"project",selected:"env",
 healthState:"healthy" as "healthy"|"disconnected",sampleConnection:"account",provider:"sandbox",revisionError:false}));
vi.mock("@/components/screens/project-data",()=>({useSelectedEnv:()=>({data:{project:{workspaceId:"workspace",id:"project"}},
 env:{id:"env",projectId:"project",name:"Test",deployedRevisionId:"rev",class:"sandbox",connectionId:"account"},projectId:ctx.project,slug:"test"})}));
vi.mock("@/components/shell/shell-context",()=>({useShell:()=>({boot:{workspace:{id:ctx.workspace},providers:[],connections:[{id:"account",workspaceId:ctx.workspace,provider:ctx.provider,status:ctx.healthState}]}})}));
vi.mock("@/components/shell/project-context",()=>({useProjectData:()=>({selectedEnvId:ctx.selected,deployments:[]})}));
vi.mock("@/lib/client/api",()=>({useJson:(url:string|null)=>{
 if(url)ctx.urls.push(url);const shared={error:undefined,loading:false,refresh:()=>{}};
 if(url?.startsWith("/api/revisions/"))return {...shared,error:ctx.revisionError?{status:403}:undefined,data:{revision:{id:"rev",projectId:ctx.revisionProject,number:1,manifest:{version:2,bindings:[],routes:[],resources:[],services:[{id:"web",name:"Portfolio",kind:"web",ownership:"managed",source:{type:"image",image:"sample.invalid/site"}}]}}}};
 if(url?.startsWith("/api/health/"))return {...shared,data:{environmentId:"env",revisionId:"rev",state:"simulated",source:"local_sandbox",simulated:true,generatedBy:"Local Sandbox simulator",provider:{id:"sandbox"},generatedAt:new Date().toISOString(),sampleScope:{workspaceId:"workspace",projectId:"project",connectionId:ctx.sampleConnection},services:{web:{status:"ok",replicasReady:1,replicasDesired:1,reason:"RAW_UNPUBLISHED_DETAIL"}}}};
 return {...shared,data:undefined};}}));
function Scope(){const s=useRunningSystem(),h=s.overviewHealthRead;return <p>{h?.state} | {String(s.statuses.web?.healthChecked??false)} | {s.statuses.web?.reason} | provider: {s.provider.id??"unknown"}</p>;}
beforeEach(()=>Object.assign(ctx,{workspace:"workspace",project:"project",revisionProject:"project",selected:"env",healthState:"healthy",sampleConnection:"account",provider:"sandbox",revisionError:false,urls:[]}));
it("actual UI hook requests only the current authorized revision; an unavailable or unrelated history cannot start or retain a health read",()=>{
 const h=mount(<Scope/>);expect(text(h)).toMatch(/simulated.*true/);expect(text(h)).not.toContain("RAW_UNPUBLISHED_DETAIL");expect(ctx.urls).toContain("/api/health/env?rev=rev");
 for(const patch of [{revisionError:true},{revisionError:false,revisionProject:"other"},{revisionProject:"project",selected:"other"},{selected:"env",workspace:"other"}]){
  Object.assign(ctx,patch,{urls:[]});rerender(h,<Scope/>);expect(ctx.urls.some(s=>s.startsWith("/api/health/"))).toBe(false);
  expect(text(h)).toMatch(/unavailable.*false/);}
});
it("never converts simulator rows into healthy AWS or an after-revoke status and keeps another connection's result out",()=>{
 const h=mount(<Scope/>);
 for(const patch of [{provider:"aws"},{provider:"sandbox",healthState:"disconnected"},{healthState:"healthy",sampleConnection:"other"}]){
  Object.assign(ctx,patch);rerender(h,<Scope/>);expect(text(h)).toMatch(/unavailable.*false/);expect(h.textContent).not.toContain("RAW_UNPUBLISHED_DETAIL");expect(text(h)).toContain("provider: "+ctx.provider);}
});
