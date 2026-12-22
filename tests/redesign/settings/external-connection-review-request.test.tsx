// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExternalConnectionReview } from "@/components/panels/service/external-connection-review";
import { externalConnectionRequestModel as make, externalConnectionRequestScopeKey as scoped, type ExternalRequestPanelRead } from "@/lib/view/external-connection-review";

const now = Date.parse("2026-12-22T15:40:30.000Z");
const stamp = (offset:number)=>new Date(now+offset).toISOString();
const route={workspaceId:"ws",actorId:"person",projectId:"project",slug:"portfolio",environmentId:"staging-id",serviceId:"web",profile:"postgres-direct" as const};
const scopeKey=scoped(route)!;
const vars={slug:route.slug,environmentId:route.environmentId,serviceId:route.serviceId};
const digest="a".repeat(64);
const meta={selectedKeys:["DATABASE_URL"],effect:"none" as const,setup:"metadata-missing" as const,keyStates:[{key:"DATABASE_URL",state:"missing" as const}]};
const proposal={...meta,proposalToken:digest,expiresAt:stamp(60_000)};
const saved={...meta,requestId:"3a86c59f-128c-4af1-9fd2-cf77285a7c36",profile:route.profile,state:"requested" as const,version:1,requestedAt:stamp(-50_000),updatedAt:stamp(-30_000),canWithdraw:true};
const raw=(extra:Partial<ExternalRequestPanelRead>={}):ExternalRequestPanelRead=>({scopeKey,profile:route.profile,selectedKeys:["DATABASE_URL"],readAtMs:now,
  variablesScope:vars,scopeLabels:{project:"Portfolio",environment:"Staging",service:"Web"},request:null,proposal,...extra});
let host:HTMLDivElement,root:Root;
function render(model=make(scopeKey,raw(),now),ops:{onRequest?:()=>void;onWithdraw?:()=>void;busy?:boolean;expectedScopeKey?:string}={}){
  act(()=>root.render(<ExternalConnectionReview model={model} expectedScopeKey={scopeKey} {...ops}/>));
}
const button=(t:string)=>Array.from(host.querySelectorAll("button")).find(b=>b.textContent===t);
const click=(e:HTMLElement|undefined)=>{expect(e).toBeTruthy();act(()=>e!.click());};
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(now);vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);vi.stubGlobal("fetch",vi.fn(()=>{throw Error("no remote reads or writes");}));
  host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(()=>{act(()=>root.unmount());host.remove();expect(fetch).not.toHaveBeenCalled();vi.unstubAllGlobals();vi.useRealTimers();});

describe("scope-bound operator review request (never grants a connection)",()=>{
  it("is an inert, truthful receipt without callbacks and never serializes a proposal token or vault ref",()=>{
    const view=make(scopeKey,raw(),now);
    expect(JSON.stringify(view)).not.toContain(digest);
    render(view);
    expect(host.textContent).toContain("No matching request recorded");expect(host.textContent).toContain("Policy qualification is checked separately.");
    expect(host.textContent).toContain("DATABASE_URL");expect(host.textContent).toContain("Portfolio");expect(host.textContent).toContain("Staging");
    expect(host.querySelector("form,input,button")).toBeNull();expect(host.innerHTML).not.toMatch(/vault:|secretsmanager|a{64}/);
    expect(host.querySelector("a")?.getAttribute("href")).toBe("/p/portfolio?env=staging-id&panel=service&service=web&tab=variables");
  });
  it("links actual git-import service identifiers, but does not print them or accept a different service/id",()=>{
    const serviceId="git-"+"fedcba0987654321".repeat(2),s=scoped({...route,serviceId})!;
    const repaired=make(s,raw({scopeKey:s,variablesScope:{...vars,serviceId}}),now);
    render(repaired,{expectedScopeKey:s});
    expect(host.querySelector("a")?.getAttribute("href")).toBe("/p/portfolio?env=staging-id&panel=service&service="+serviceId+"&tab=variables");
    expect(host.textContent).not.toContain(serviceId);
    render(make(s,raw({scopeKey:s,variablesScope:{...vars,serviceId:"git-"+"1".repeat(32)}}),now),{expectedScopeKey:s});
    expect(host.querySelector("a")).toBeNull();
  });
  it("offers an explicit triage request for missing source-declared metadata; confirms once, never implies it was saved",()=>{
    const called=vi.fn();
    render(make(scopeKey,raw(),now),{onRequest:called});
    click(button("Request operator review"));expect(called).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe("Cancel");
    click(button("Cancel"));expect(called).not.toHaveBeenCalled();
    click(button("Request operator review"));
    const commit=button("Save review request");act(()=>{commit?.click();commit?.click();});
    expect(called).toHaveBeenCalledTimes(1);expect(host.textContent).toContain("Check the saved request");
    expect(host.textContent).not.toMatch(/Request recorded|connected|operator notified/i);
  });
  it("holds absent, expired, long-window, wrong-purpose, stale, foreign, unknown, or catalog-only proposals",()=>{
    const valid=raw();
    for(const candidate of [
      {...valid,proposal:null}, {...valid,proposal:{...proposal,expiresAt:stamp(-5)}}, {...valid,proposal:{...proposal,expiresAt:stamp(130_000)}},
      {...valid,proposal:{...proposal,effect:"connect"}}, {...valid,readAtMs:now-130_000},
      {...valid,scopeKey:"another"}, {...valid,request:undefined}, {...valid,profile:"postgres-transaction-pooler"},
      {...valid,proposal:{...proposal,selectedKeys:["POSTGRES_URL"]}}, {...valid,selectedKeys:["DATABASE_URL","DATABASE_URL"]},
      {...valid,keyStates:[]}
    ]){
      render(make(scopeKey,candidate,now),{onRequest:vi.fn()});expect(button("Request operator review")).toBeUndefined();
    }
    render(make(scopeKey,raw(),now),{onRequest:vi.fn(),expectedScopeKey:"other"});
    expect(host.textContent).not.toMatch(/DATABASE_URL|Portfolio|Staging/);expect(host.querySelector("button,a")).toBeNull();
  });
  it("withdraws only this positively withdrawable pending request; separate historical dispositions never grant policy",()=>{
    const called=vi.fn();render(make(scopeKey,raw({request:saved,proposal:null}),now),{onWithdraw:called});expect(host.textContent).toContain("Request recorded");
    expect(host.querySelector("time")?.getAttribute("datetime")).toBe(saved.updatedAt);
    click(button("Withdraw review request"));expect(called).not.toHaveBeenCalled();click(button("Confirm withdrawal"));expect(called).toHaveBeenCalledOnce();
    for(const state of ["operator-reviewed","withdrawn"] as const){
      render(make(scopeKey,raw({request:{...saved,state,canWithdraw:false},proposal:null}),now),{onWithdraw:vi.fn()});
      expect(host.querySelector("button")).toBeNull();expect(host.textContent).toContain(state==="operator-reviewed"?"Reviewed by an operator":"Request withdrawn");
      expect(host.textContent).toContain("No provider connection is tested");expect(host.textContent).not.toMatch(/policy qualified|access granted/i);
    }
    render(make(scopeKey,raw({request:{...saved,canWithdraw:false},proposal:null}),now),{onWithdraw:vi.fn()});expect(host.querySelector("button")).toBeNull();
  });
  it("shows earlier keys without reusing their receipt, holds a different open request and allows a fresh request after either terminal event",()=>{
    const other={...proposal,selectedKeys:["POSTGRES_URL"],keyStates:[{key:"POSTGRES_URL",state:"draft-only" as const}]};
    const submit=vi.fn(),withdraw=vi.fn(),opts={onWithdraw:withdraw,onRequest:submit};
    render(make(scopeKey,raw({selectedKeys:other.selectedKeys,proposal:other,request:saved}),now),opts);
    expect(button("Withdraw review request")).toBeTruthy();expect(button("Request another review")).toBeUndefined();expect(host.textContent).toContain("Keys on the open request: DATABASE_URL");
    for(const state of ["withdrawn","operator-reviewed"] as const){
      render(make(scopeKey,raw({selectedKeys:other.selectedKeys,proposal:other,request:{...saved,state,canWithdraw:false}}),now),opts);
      expect(host.textContent).toContain("Keys on the previous request: DATABASE_URL");expect(host.textContent).toContain("POSTGRES_URL");
      expect(button("Withdraw review request")).toBeUndefined();click(button("Request another review"));click(button("Save review request"));
    }
    expect(submit).toHaveBeenCalledTimes(2);expect(withdraw).not.toHaveBeenCalled();
  });
  it("loses pending selection before an expired action or a freshly replaced same-minute receipt",()=>{
    const cb=vi.fn(), old=make(scopeKey,raw(),now);render(old,{onRequest:cb});click(button("Request operator review"));
    render(make(scopeKey,raw({proposal:{...proposal,proposalToken:"b".repeat(64)}}),now),{onRequest:cb});
    expect(button("Save review request")).toBeUndefined();click(button("Request operator review"));
    act(()=>vi.advanceTimersByTime(60_001));expect(button("Save review request")).toBeUndefined();expect(cb).not.toHaveBeenCalled();
    act(()=>vi.advanceTimersByTime(60_000));expect(host.textContent).toContain("Review details are unavailable");
    expect(host.querySelector("a,button,details")).toBeNull();
  });
  it("does not expose a DSN/reference, unrequested data, mismatched route or unsupported Auth pair",()=>{
    const value="postgres://hidden:NOT_PUBLIC@private.invalid/x";
    render(make(scopeKey,raw({scopeLabels:{project:value,service:"arn:aws:secretsmanager:private",environment:"ghp_text_for_redaction"}}),now));
    expect(host.innerHTML).not.toMatch(/NOT_PUBLIC|secretsmanager:private|ghp_/);
    for(const candidate of [{...raw(),proposal:{...proposal,dsn:value}},{...raw(),request:{...saved,value}},
      raw({variablesScope:{...vars,environmentId:"wrong-env"}})]){
      render(make(scopeKey,candidate,now));expect(host.innerHTML).not.toContain(value);expect(host.querySelector("a")).toBeNull();
    }
    const names=["NEXT_PUBLIC_SUPABASE_URL","NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"], auth=scoped({...route,profile:"supabase-auth"})!;
    const authRead={...raw(),scopeKey:auth,profile:"supabase-auth",selectedKeys:names,proposal:{...proposal,selectedKeys:names,keyStates:names.map(k=>({key:k,state:"metadata-present"})),setup:"metadata-present-unverified"}};
    const good=make(auth,authRead,now);expect(good.kind==="scoped"&&good.proposalUntil).toBe(now+60_000);
    expect(make(auth,{...authRead,selectedKeys:["SUPABASE_URL",names[1]]},now)).toEqual({kind:"unavailable"});
    expect(make(scopeKey,raw({request:{...saved,profile:"postgres-session-pooler"}}),now)).toEqual({kind:"unavailable"});
  });
});
