/** @vitest-environment jsdom */
import {act} from "react";
import {afterEach,expect,it,vi} from "vitest";
import {overviewHealthRead,OVERVIEW_SIMULATION_WINDOW_MS,type OverviewHealthRead} from "@/lib/view/overview-health-read";
import {useOverviewHealthWindow} from "@/lib/client/overview-health-window";
import {OverviewServicesTable} from "@/app/(product)/p/[slug]/overview/overview-parts";
import type {OverviewRow} from "@/lib/view/project-views-overview";
import {mount,rerender,text} from "../../screens/platform/render";

vi.mock("next/link",()=>({default:({children,...props}:React.ComponentProps<"a">)=><a {...props}>{children}</a>}));
const instant="2026-12-20T05:06:07.000Z",now=Date.parse(instant);
const scope={workspaceId:"workspace",projectId:"project",environmentId:"env",revisionId:"rev",connectionId:"account",localSandbox:true};
const raw={environmentId:"env",revisionId:"rev",provider:{id:"sandbox"},state:"simulated",generatedBy:"Local Sandbox simulator",source:"local_sandbox",simulated:true,
 generatedAt:instant,sampleScope:{workspaceId:"workspace",projectId:"project",connectionId:"account"},services:{web:{status:"ok",replicasReady:2,replicasDesired:2,reason:"PRIVATE_RAW_DIAGNOSTIC"},unlisted:{status:"ok",replicasReady:3,replicasDesired:3}}};
const read=(x:unknown=raw,t=now)=>overviewHealthRead(scope,x,false,false,["web"],t);
const rows:OverviewRow[]=[
 {id:"web",name:"Portfolio",nodeType:"service",mark:"web",role:"Web",address:null,instances:3,costUsd:undefined,costLabel:"—"},
 {id:"other",name:"Worker",nodeType:"service",mark:"worker",role:"Worker",address:null,instances:1,costUsd:0,costLabel:"$0"},
 {id:"pg",name:"Postgres",nodeType:"resource",mark:"postgres",role:"Database",address:null,instances:1,costUsd:undefined,costLabel:"—"}];
function table(healthRead?:OverviewHealthRead){return <OverviewServicesTable rows={rows} priced={false} rowHref={id=>`/p/atlas?env=env&service=${id}`} healthRead={healthRead} simulated statuses={{web:{simulated:false,state:"online",label:"Online",tone:"ok",healthChecked:true}}}/>;}
afterEach(()=>vi.useRealTimers());
it("permits only a dated, matching and appropriately scoped Local Sandbox response; no stale/future/revoked or provider identity treated as health",()=>{
 expect(read()).toEqual({state:"simulated",generatedAt:instant,samples:{web:{state:"ok",ready:2,desired:2}}});
 for(const v of [{environmentId:"old"},{revisionId:"old"},{state:"real"},{source:null},{simulated:false},{provider:{id:"aws"}},{generatedBy:"third party"},
  {sampleScope:{...raw.sampleScope,workspaceId:"old"}},{sampleScope:{...raw.sampleScope,projectId:"old"}},{sampleScope:{...raw.sampleScope,connectionId:"old"}},{generatedAt:"garbage"},{generatedAt:undefined}]){
  expect(read({...raw,...v})).toEqual({state:"unavailable"});}
 expect(overviewHealthRead({...scope,localSandbox:false},raw,false,false,["web"],now).state).toBe("unavailable");
 expect(overviewHealthRead(scope,raw,false,true,["web"],now).state).toBe("unavailable");
 expect(read(raw,now+OVERVIEW_SIMULATION_WINDOW_MS-1).state).toBe("simulated");expect(read(raw,now+OVERVIEW_SIMULATION_WINDOW_MS).state).toBe("unavailable");expect(read(raw,now-1).state).toBe("unavailable");
});
it("rejects malformed and out-of-scope node samples without exposing diagnostics or widening a service list",()=>{
 for(const v of [{replicasReady:2,replicasDesired:1,status:"ok"},{replicasReady:-1,replicasDesired:3,status:"ok"},{replicasReady:0.5,replicasDesired:1,status:"ok"},{replicasReady:1,replicasDesired:1,status:"unknown"}]){
  expect(read({...raw,services:{web:v}})).toEqual({state:"not-reported"});}
 expect(overviewHealthRead(scope,raw,false,false,["pg"],now).state).toBe("not-reported");
 expect(overviewHealthRead(scope,undefined,true,false,["web"],now).state).toBe("loading");
 expect(overviewHealthRead(scope,undefined,false,true,["web"],now).state).toBe("unavailable");
 expect(read({...raw,state:"unavailable",source:null,simulated:false,services:{}})).toEqual({state:"not-reported"});
});
it("has a readable status for every row; a desired count, green global chip and prior successful release cannot substitute for runtime measurements",()=>{
 const h=mount(table());const cells=()=>[...h.querySelectorAll("tbody tr")].map(r=>[...r.querySelectorAll("td")].map(text));
 expect(h.querySelector('table')?.getAttribute("aria-labelledby")).toBe("overview-services");
 expect(text(h.querySelector("thead")!)).toMatch(/Runtime health.*Desired instances/);expect(cells().map(c=>c[1])).toEqual(["No health reading","No health reading","Not measured"]);
 expect(cells()[0]?.[2]).toBe("3");expect(h.textContent).not.toMatch(/Online|simulated/i);
 rerender(h,table({state:"loading"}));expect(cells()[0]?.[1]).toBe("Checking health…");
 rerender(h,table({state:"unavailable"}));expect(cells()[0]?.[1]).toBe("Health unavailable");
 rerender(h,table(read()));expect(cells().map(c=>c[1])).toEqual(["2/2 ready","No health reading","Not measured"]);expect(h.innerHTML).not.toContain("PRIVATE_RAW_DIAGNOSTIC");
 const tm=h.querySelector("time");expect(tm?.dateTime).toBe(instant);expect(tm?.textContent).toContain("UTC");expect(h.textContent?.match(/simulated/gi)).toHaveLength(1);
 const anchors=[...h.querySelectorAll<HTMLAnchorElement>("tbody a")];expect(anchors.map(a=>a.getAttribute("href"))).toEqual(rows.map(r=>`/p/atlas?env=env&service=${r.id}`));
 for(const a of anchors){expect(a.tabIndex).toBe(0);a.focus();expect(document.activeElement).toBe(a);}expect(h.querySelector('button,[role=alert]')).toBeNull();
});
it("a mounted snapshot withdraws at its exact expiry and even a stalled initial request loses Checking after 20s, without stealing focus",async()=>{
 vi.useFakeTimers();vi.setSystemTime(now);
 function Subject({sample,keyId}:{sample:OverviewHealthRead;keyId:string}){return <>{table(useOverviewHealthWindow(sample,keyId))}<button>Next pane</button></>;}
 const h=mount(<Subject sample={read()} keyId="a"/>),button=h.querySelector("button")!;button.focus();
 await act(async()=>{await vi.advanceTimersByTimeAsync(OVERVIEW_SIMULATION_WINDOW_MS-1);});expect(h.textContent).toContain("2/2 ready");
 await act(async()=>{await vi.advanceTimersByTimeAsync(1);});expect(h.textContent).toContain("Health unavailable");expect(h.textContent).not.toContain("2/2 ready");expect(document.activeElement).toBe(button);
 rerender(h,<Subject sample={{state:"loading"}} keyId="b"/>);expect(h.textContent).toContain("Checking health…");await act(async()=>{await vi.advanceTimersByTimeAsync(20_000);});expect(h.textContent).toContain("Health unavailable");
});
