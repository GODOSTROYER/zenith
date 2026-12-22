/** @vitest-environment jsdom */
import {act} from "react";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {mount,click,flush,button,text,rerender} from "../../screens/platform/render";
import type {Deployment} from "@/lib/domain/types";
import {DeploymentPage} from "@/app/(product)/p/[slug]/deploys/[deploymentId]/deployment-page";
import {DeploymentDetail} from "@/app/(product)/p/[slug]/deploys/deployment-detail";
import {RevisionCard} from "@/app/(product)/p/[slug]/deploys/revision-card";
const s=vi.hoisted(()=>({actor:"user",role:"editor",query:"env=env",row:{} as Deployment,stream:[] as (string|null)[],poll:[] as number[],
 requests:[] as {p:string;method:string;body?:unknown}[],result:"cancelled",canCancel:true,holdState:"validated_held",mode:"customer-owned",mfa:false,wrongEcho:"",refresh:vi.fn(),
 delayed:undefined as undefined|((r:Response)=>void),delay:false,evt:undefined as undefined|((type:string,v:unknown)=>void)}));
const context=()=>({boot:{workspace:{id:"ws"},user:{id:s.actor},role:s.role}});
vi.mock("next/navigation",()=>({useSearchParams:()=>new URLSearchParams(s.query),usePathname:()=>"/p/studio/deploys/d",useRouter:()=>({push:vi.fn(),replace:vi.fn(),prefetch:vi.fn()})}));
vi.mock("next/link",()=>({default:({children,prefetch:_p,...rest}:React.ComponentProps<"a">&{prefetch?:boolean})=><a {...rest}>{children}</a>}));
vi.mock("@/components/shell/shell-context",async orig=>({...await orig<typeof import("@/components/shell/shell-context")>(),useShell:()=>context(),useShellOptional:()=>context()}));
vi.mock("@/components/shell/project-context",async orig=>({...await orig<typeof import("@/components/shell/project-context")>(),useProjectDataOptional:()=>({project:{id:"p",workspaceId:"ws",slug:"studio"},environments:[{id:"env",projectId:"p"}]})}));
vi.mock("@/components/deploy/run/use-release-facts",()=>({useReleaseFacts:(d:Deployment|null)=>d?{projectId:"p",environment:{id:"env",projectId:"p"},slug:"studio"}:null}));
vi.mock("@/app/(product)/p/[slug]/deploys/[deploymentId]/run-view",()=>({RunView:()=> <h1>Ordinary active run</h1>,CompactRunView:()=> <h1>Ordinary compact run</h1>}));
vi.mock("@/lib/client/api",async orig=>({...await orig<typeof import("@/lib/client/api")>(),
 useJson:(url:string|null,poll:number)=>{s.poll.push(poll);return {data:url?{scope:{workspaceId:"ws",projectId:"p",environmentId:"env",deploymentId:"d"},deployment:s.row}:undefined,refresh:s.refresh};},
 useEventStream:(url:string|null,_events:string[],fn:(type:string,v:unknown)=>void)=>{s.stream.push(url);s.evt=fn;return {connected:!!url};}
}));
const render=()=><DeploymentPage deploymentId="d"/>;
const receipt=(extra:Record<string,unknown>={})=>({ok:true,dispatchEnabled:false,workspaceId:"ws",principalId:s.actor,projectId:"p",environmentId:"env",deploymentId:"d",revisionId:"r3",
 dispatchId:"a35fc060-16ff-40bb-aa8a-fd2e7865b23b",generation:1,mode:s.mode,state:s.holdState,region:"ap-south-1",reviewDigest:"a".repeat(64),source:{serviceId:"web",commitSha:"a".repeat(40)},
 validUntil:"2020-01-01T00:00:00.000Z",reserved:{buildSlots:1,runtimeTasks:2,upperCostMilliUsd:25000},...extra});
beforeEach(()=>{
 Object.assign(s,{actor:"user",role:"editor",query:"env=env",mode:"customer-owned",result:"cancelled",holdState:"validated_held",mfa:false,canCancel:true,wrongEcho:"",delay:false,delayed:undefined,evt:undefined,stream:[],poll:[],requests:[],
 row:{id:"d",projectId:"p",environmentId:"env",revisionId:"r3",status:"planning",executor:"workflow",guidedReviewHeld:true,createdAt:"2026-12-18T13:00:00.000Z",changeSummary:"Never use this run summary as a URL",actor:{type:"user",id:"user",name:"Fixture"},steps:[],outputs:[],estCostDeltaUsd:0}});
 s.refresh.mockReset();
 vi.stubGlobal("fetch",vi.fn(async(path:string,init?:RequestInit)=>{
  const p=new URL(String(path),"http://fixture.invalid"),method=init?.method??"GET";s.requests.push({p:p.pathname+p.search,method,...(init?.body?{body:JSON.parse(String(init.body))}:{})});
  if(s.delay)return await new Promise<Response>(r=>{s.delayed=r;});
  if(p.pathname!=="/api/beta/release-rehearsal")return Response.json({error:"Unrelated"},{status:404});
  if(method==="POST"&&s.mfa)return Response.json({ok:false,code:"mfa_required"},{status:403});
  return Response.json(method==="GET"?receipt({canCancel:s.canCancel,...(s.wrongEcho?{revisionId:s.wrongEcho}:{})}):receipt({state:s.result,...(s.wrongEcho?{deploymentId:s.wrongEcho}:{})}));
 }));
});
afterEach(()=>vi.unstubAllGlobals());
it.each(["customer-owned","zenith-managed"])("renders the actual held %s run, accepts no workflow events, and releases only the exact native reservation after confirmation",async mode=>{
 s.mode=mode;const h=mount(render());expect(text(h.querySelector("h1")!)).toBe("Release held locally");
 expect(s.stream.every(x=>x===null)).toBe(true);expect(s.poll.at(-1)).toBe(0);expect(s.requests).toEqual([]);
 act(()=>s.evt?.("status",{deploymentId:"d",seq:2,type:"status",status:"succeeded"}));
 expect(text(h)).not.toMatch(/Deploying revision|deployment keeps running|Cancel deployment|Open public URL|Retry deployment|Roll back|unverified\.invalid/i);
 click(button(h,"Check hold details"));await flush();
 expect(text(h)).toContain(mode==="customer-owned"?"Customer-owned AWS":"Zenith-managed AWS");expect(text(h)).toContain("ap-south-1");
 const q=new URL(s.requests[0].p,"http://fixture.invalid");expect(Object.fromEntries(q.searchParams)).toEqual({workspaceId:"ws",principalId:"user",projectId:"p",environmentId:"env",view:"attempt",deploymentId:"d"});
 click(button(h,"Release local hold"));expect(s.requests.map(r=>r.method)).toEqual(["GET"]);click(button(h,"Keep hold"));
 click(button(h,"Release local hold"));click(button(h,"Confirm release of hold"));await flush();
 expect(s.requests.map(r=>r.method)).toEqual(["GET","POST"]);expect(s.requests[1].body).toEqual({workspaceId:"ws",principalId:"user",projectId:"p",environmentId:"env",operation:"cancel",deploymentId:"d"});
 expect(text(h.querySelector("h1")!)).toBe("Local hold released");expect(text(h)).not.toContain("Release held locally");expect(s.refresh).toHaveBeenCalledOnce();
});
it.each(["details","summary","log","recovery"])("never offers generic runner/recovery for the canonical released tombstone (%s)",intent=>{
 s.query="env=env&view=details"+(intent==="details"?"":"&section="+intent);
 s.row={...s.row,status:"cancelled",endedAt:"2026-12-18T13:07:00.000Z"};const h=mount(render());
 expect(text(h.querySelector("h1")!)).toBe("Local hold released");expect(h.querySelector('button')).toBeNull();expect(s.requests).toEqual([]);
 expect(text(h)).not.toMatch(/Deploying revision|View run log|Review rollback|Cancel deployment|Recorded a deployment/);expect(s.stream.every(x=>x===null)).toBe(true);
 expect(h.querySelector('a[href="/p/studio/deploys?env=env"]')).not.toBeNull();
});
it("withdraws an optimistic success on ambiguous POST, returned foreign deployment, and leased reconciliation",async()=>{
 const h=mount(render());s.wrongEcho="other";click(button(h,"Check hold details"));await flush();expect(text(h)).not.toContain("Release local hold");expect(text(h)).toContain("could not be confirmed");
 s.wrongEcho="";s.holdState="leased";click(button(h,"Check hold details"));await flush();click(button(h,"Release local hold"));s.wrongEcho="other";click(button(h,"Confirm release of hold"));await flush();
 expect(text(h)).toContain("Release was not confirmed");expect(text(h)).not.toContain("Local hold released.");expect(s.refresh).not.toHaveBeenCalled();
 s.wrongEcho="";s.result="reconciliation_required";click(button(h,"Check hold details"));await flush();click(button(h,"Release local hold"));click(button(h,"Confirm release of hold"));await flush();
 expect(text(h)).toContain("Capacity has not been released.");expect(text(h)).not.toContain("Local hold released.");
});
it("only offers a status check to a signed editor or admin; nonowner and MFA denial never imply release",async()=>{
 s.role="viewer";const h=mount(render());expect(h.querySelector("button")).toBeNull();s.role="editor";rerender(h,render());
 s.canCancel=false;click(button(h,"Check hold details"));await flush();expect(text(h)).not.toContain("Release local hold");s.canCancel=true;click(button(h,"Refresh hold details"));await flush();
 click(button(h,"Release local hold"));s.mfa=true;click(button(h,"Confirm release of hold"));await flush();expect(h.querySelector('a[href="/account/mfa/challenge"]')).not.toBeNull();expect(text(h)).not.toContain("Local hold released.");
});
it("drops a late old-principal hold receipt and refuses an inconsistent held result without using a URL",async()=>{
 const h=mount(render());s.delay=true;click(button(h,"Check hold details"));const old=s.delayed!;s.actor="other";rerender(h,render());await act(async()=>old(Response.json(receipt({principalId:"user",canCancel:true}))));
 expect(text(h)).not.toContain("Customer-owned AWS");expect(text(h)).not.toContain("Release local hold");
 s.row={...s.row,status:"succeeded",operationId:"unexpected",outputs:[{kind:"url",label:"pretend",key:"url",value:"https://unverified.invalid"}]};rerender(h,render());
 expect(text(h.querySelector("h1")!)).toBe("Hold status unconfirmed");expect(h.innerHTML).not.toContain("unverified.invalid");expect(h.querySelector("button")).toBeNull();expect(s.stream.every(x=>x===null)).toBe(true);
});
it("history uses an exact link instead of a second session or spinner, while an ordinary active run still opens its real stream",()=>{
 const h=mount(<><RevisionCard deployment={s.row} selected revisionNumber={3} message="Untrusted deployment prose" liveRelease onSelect={()=>{}}/><DeploymentDetail snapshot={s.row} slug="studio" projectId="p" environmentId="env" envName="Staging" isProd={false} connectionId="c" revisionNumbers={new Map()} onChanged={()=>{}}/></>);
 expect(text(h)).toContain("Release held locally");expect(text(h)).not.toMatch(/Untrusted deployment prose|Cancel deployment|Deploying revision/);
 expect(h.querySelector('a[href="/p/studio/deploys/d?env=env&view=details"]')).not.toBeNull();expect(s.stream.filter(Boolean)).toEqual([]);
 s.row={...s.row,guidedReviewHeld:undefined,status:"applying"};rerender(h,render());
 expect(text(h)).toMatch(/Ordinary (?:active|compact) run/);expect(s.stream.at(-1)).toMatch(/^\/api\/deployments\/d\/events\?/);expect(s.poll.at(-1)).toBeGreaterThan(0);
});
