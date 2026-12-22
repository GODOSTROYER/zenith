// @vitest-environment jsdom
import {act} from "react";
import {createRoot,type Root} from "react-dom/client";
import {renderToString} from "react-dom/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {EnvironmentSecretStatusCard} from "@/components/panels/service/environment-secret-status";
import {environmentSecretSummary} from "@/lib/view/environment-secret-summary";
import {
  readEnvironmentSecretStatus,type EnvironmentSecretReadContext,type EnvironmentSecretStatus,
} from "@/lib/view/environment-secret-status";

const now=Date.parse("2026-12-22T19:15:00.000Z"), stamp=(delta:number)=>new Date(now+delta).toISOString();
const ctx:EnvironmentSecretReadContext={scope:{workspaceId:"workspace-first",principalId:"principal-anne",projectId:"project-source",
  environmentId:"staging-observation",serviceId:"git-"+"f6".repeat(16),key:"DATABASE_URL"},workspaceRole:"admin",access:"scoped-read",epoch:4};
const raw=(source:unknown,legacy="project-shared-reference",extra:Record<string,unknown>={})=>({
  format:"zenith.environment-secret.metadata.v1",scope:ctx.scope,checkedAt:stamp(0),validUntil:stamp(50_000),source,legacy,
  delivery:"not-established",effect:"none",...extra,
});
const observation=(source:unknown,legacy?:string,extra?:Record<string,unknown>)=>readEnvironmentSecretStatus(ctx,ctx.epoch,raw(source,legacy,extra),now);
const active=()=>observation({state:"active",generation:7,updatedAt:stamp(-2000)});
let root:Root,host:HTMLDivElement;
const render=(v:EnvironmentSecretStatus,current:EnvironmentSecretReadContext|null=ctx)=>act(()=>root.render(<EnvironmentSecretStatusCard current={current} status={v}/>));
beforeEach(()=>{
  vi.useFakeTimers();vi.setSystemTime(now);vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("fetch",vi.fn(()=>{throw Error("no browser or provider calls allowed");}));
  host=document.createElement("div");document.body.append(host);root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();expect(fetch).not.toHaveBeenCalled();vi.unstubAllGlobals();vi.useRealTimers();});
describe("standalone environment secret metadata",()=>{
  it("labels the verified key and two independent source scopes; has no credential or action control",()=>{
    render(observation({state:"not-enrolled"}));const h=host.querySelector("h3")!,section=host.querySelector("section")!;
    expect(section.getAttribute("aria-labelledby")).toBe(h.id);expect(h.textContent).toContain("DATABASE_URL");
    expect([...host.querySelectorAll("dt")].map(x=>x.textContent)).toEqual(["Selected environment","Project draft"]);
    expect([...host.querySelectorAll("dd")].map(x=>x.textContent)).toEqual(["Not enrolled","Project-shared reference"]);
    expect(host.textContent).toContain("requires a fresh value");expect(host.textContent).toContain("is not a fallback");
    expect(host.querySelector("input,textarea,form,button,a,[contenteditable]")).toBeNull();
    expect(host.outerHTML).not.toMatch(/principal-anne|staging-observation|git-f6f6|project-source|workspace-first/);
  });
  it("never serializes per-key status into server-rendered markup before the client checks its current selection",()=>{
    const html=renderToString(<EnvironmentSecretStatusCard current={ctx} status={active()}/>);
    expect(html).toContain("unavailable");expect(html).not.toMatch(/DATABASE_URL|Record change|project-shared|principal-anne|staging-observation/i);
  });
  it("shows a bounded source-generation observation, never a provider version or inferred rotation, via a native disclosure",()=>{
    render(active());const detail=host.querySelector("details")!,summary=detail.querySelector("summary")!;
    expect(detail.open).toBe(false);expect(summary.textContent).toBe("Scope and rotation");act(()=>summary.click());expect(detail.open).toBe(true);
    expect(host.textContent).toContain("Enrolled in Zenith");expect(host.textContent).toContain("Record change 7");
    expect([...host.querySelectorAll("time")].map(t=>t.dateTime)).toEqual([stamp(-2000),stamp(0)]);
    expect(host.textContent).toContain("does not change a running service");expect(host.textContent).not.toMatch(/version 7|rotation pending|successfully rotated|automatically delivered/i);
    expect(host.textContent).toContain("Provider delivery is not established");
    act(()=>summary.click());expect(detail.open).toBe(false);
  });
  it("distinguishes enrollment, retirement, reenrollment and each project-reference observation",()=>{
    for(const [state,label] of [["retired","Retired in Zenith"],["requires-reenrollment","Re-entry required"]] as const){
      render(observation({state,generation:9,updatedAt:stamp(-900)}));
      expect(host.querySelector("dd")?.textContent).toBe(label);expect(host.textContent).not.toMatch(/provider credential revoked|fallback enabled/i);
    }
    for(const [legacy,label] of [["other-reference","Other reference"],["not-referenced","No project-shared reference identified"],["not-checked","Not checked"]]){
      render(observation({state:"not-enrolled"},legacy));expect([...host.querySelectorAll("dd")].at(-1)?.textContent).toBe(label);
      expect(host.textContent).not.toMatch(/shared value on file|has a shared value|connection verified/i);
    }
  });
  it("withdraws private labels and history on the same render after a scope/authority/epoch change; no sibling fallback or disclosure carryover",()=>{
    const read=active();render(read);act(()=>host.querySelector("summary")!.click());expect(host.querySelector("details")?.open).toBe(true);
    for(const alt of [null,{...ctx,access:"unconfirmed" as const},{...ctx,workspaceRole:null},{...ctx,epoch:ctx.epoch+1},
      ...(["principalId","workspaceId","projectId","environmentId","serviceId","key"] as const).map(k=>({...ctx,scope:{...ctx.scope,[k]:k==="key"?"OTHER_KEY":"another-scope"}}))]){
      render(read,alt);expect(host.querySelector("[role=status]")?.textContent).toContain("unavailable");
      expect(host.outerHTML).not.toMatch(/DATABASE_URL|Record change|project-shared|2026-12-22|Not enrolled|staging-observation/i);expect(host.querySelector("summary")).toBeNull();
    }
    const returned={...ctx,epoch:ctx.epoch+2};render(read,returned);
    expect(host.querySelector("[role=status]")).toBeTruthy();expect(host.textContent).not.toContain("DATABASE_URL");
    const fresh=readEnvironmentSecretStatus(returned,returned.epoch,raw({state:"active",generation:7,updatedAt:stamp(-2000)}),now);
    render(fresh,returned);expect(host.querySelector("details")?.open).toBe(false);
  });
  it("withholds unqualified, malformed or extended evidence rather than inventing absence or a working provider",()=>{
    const sentinel="private-fixture-sentinel";const testViews=[
      observation({state:"active",generation:15,updatedAt:stamp(999)}),
      observation({state:"active",generation:0,updatedAt:stamp(-4)}),
      observation({state:"not-enrolled"},undefined,{effect:"deploy"}),
      observation({state:"active",generation:1,updatedAt:stamp(-10)},undefined,{delivery:"verified",plainValue:sentinel}),
      observation({state:"not-enrolled"},undefined,{validUntil:stamp(120_001)}),
    ];
    for(const v of testViews){render(v);expect(host.querySelector("[role=status]")).toBeTruthy();expect(host.outerHTML).not.toContain(sentinel);expect(host.querySelector("dl")).toBeNull();}
    const publicCopy=JSON.stringify(environmentSecretSummary(ctx,active(),now));
    expect(publicCopy).not.toMatch(/scopeKey|workspace-first|principal-anne|staging-observation|arn:|vault:|ciphertext/i);
  });
  it("expires while left open, including a resumed page; a backward wall-clock change does not revive the expired card",()=>{
    render(active());expect(host.textContent).toContain("DATABASE_URL");act(()=>vi.advanceTimersByTime(50_001));
    expect(host.querySelector("[role=status]")).toBeTruthy();expect(host.textContent).not.toContain("DATABASE_URL");
    render(active());vi.setSystemTime(now+2000);render(active());act(()=>window.dispatchEvent(new Event("pageshow")));expect(host.textContent).not.toContain("DATABASE_URL");
  });
});
