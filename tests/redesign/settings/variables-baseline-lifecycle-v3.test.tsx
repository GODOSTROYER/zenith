/** Real restricted read hook; local synthetic fetch, no project access or live credentials. */
import {act} from "react";
import {afterEach,describe,expect,it,vi} from "vitest";
import {useConfigBaseline} from "@/components/panels/service/use-config-baseline";
import {mount,rerender,flush,click,text} from "../../screens/platform/render";

const base={workspaceId:"w",principalId:"me",projectId:"p",environmentId:"staging",revisionId:"r7",serviceId:"web"};
function Harness({scope=base,role="admin",value="literal-sentinel",on=true}:{scope?:typeof base;role?:string;value?:string;on?:boolean}){
  const status=useConfigBaseline(scope,role,[{key:"PORT",value}],on);
  return <div><output>{JSON.stringify(status)}</output>{status?.retry && <button onClick={status.retry}>Recheck</button>}</div>;
}
const good=(scope=base,key="PORT")=>({...scope, comparison:{kind:"compared",number:7,added:1,changed:0,removed:0,omitted:0,
    changes:[{key,operation:"added",after:"variable",arbitrary:"not-allowed-on-wire"}],unwanted:"opaque-response-data"}});
function fakes(){
 const reads:Array<{url:string;init:RequestInit;done:(v:Response)=>void}>=[];
 vi.stubGlobal("fetch",vi.fn((url:string,init:RequestInit)=>new Promise<Response>(done=>reads.push({url,init,done}))));
 const finish=async(index:number,status:number,data:unknown)=>{await act(async()=>reads[index].done(new Response(JSON.stringify(data),{status})));await flush();};
 return {reads,finish};
}
afterEach(()=>vi.unstubAllGlobals());
describe("Variables baseline names-only transport lifecycle",()=>{
  it("requires an exact authenticated scope, never serializes draft literals and does not repeat an unchanged read",async()=>{
    const {reads,finish}=fakes();const host=mount(<Harness role=""/>);await flush();expect(reads).toHaveLength(0);expect(text(host)).toContain("accessUnavailable");
    rerender(host,<Harness/>);await flush();expect(reads).toHaveLength(1);expect(reads[0].url).toBe("/api/projects/p/service-config-comparison?environmentId=staging&serviceId=web&revisionId=r7&workspaceId=w&principalId=me");
    expect(reads[0].init.headers).toMatchObject({"x-zenith-workspace":"w"});expect(reads[0].init.body).toBeUndefined();expect(reads[0].url).not.toContain("literal-sentinel");
    await finish(0,200,good());expect(text(host)).toContain("PORT");expect(text(host)).not.toMatch(/not-allowed-on-wire|opaque-response-data/);
    rerender(host,<Harness/>);await flush();expect(reads).toHaveLength(1);
    rerender(host,<Harness value="different-test-value"/>);await flush();expect(text(host)).not.toContain("PORT");expect(reads).toHaveLength(2);expect(reads[1].url).toBe(reads[0].url);
  });
  it("never retains a prior actor, project or environment response under a new session, even when abort races",async()=>{
    const {reads,finish}=fakes();const host=mount(<Harness/>);await flush();
    const other={...base,environmentId:"qa",principalId:"another"};rerender(host,<Harness scope={other}/>);await flush();
    expect(reads[0].init.signal?.aborted).toBe(true);
    await finish(0,200,good(base,"FIRST_ONLY"));expect(text(host)).not.toContain("FIRST_ONLY");
    await finish(1,200,good(base,"WRONG_ECHO"));expect(text(host)).toContain("accessUnavailable");expect(text(host)).not.toContain("WRONG_ECHO");expect(host.querySelector("button")).toBeNull();
  });
  it.each([401,403,404])("withholds old names and recheck on withdrawn access (%i)",async(code)=>{
    const {reads,finish}=fakes();const host=mount(<Harness/>);await flush();await finish(0,200,good(base,"ORIGINAL_NAME"));expect(text(host)).toContain("ORIGINAL_NAME");
    rerender(host,<Harness value="new-configuration"/>);await flush();expect(text(host)).not.toContain("ORIGINAL_NAME");await finish(1,code,{error:{message:"private admin details"}});
    expect(text(host)).toContain("accessUnavailable");expect(text(host)).not.toMatch(/ORIGINAL_NAME|private admin details/);expect(host.querySelector("button")).toBeNull();expect(reads).toHaveLength(2);
  });
  it("rejects a reply whose per-group rows contradict its counts, even when the aggregate total matches",async()=>{
    const {finish}=fakes();const host=mount(<Harness/>);await flush();const wrong=good();wrong.comparison.added=0;wrong.comparison.removed=1;
    await finish(0,200,wrong);expect(text(host)).toContain("unavailable");expect(text(host)).not.toContain("PORT");
  });
  it("retries only this comparison then fails closed on malformed result rows",async()=>{
    const {reads,finish}=fakes();const host=mount(<Harness/>);await flush();await finish(0,503,{error:{message:"raw internal error"}});
    const retry=host.querySelector("button")!;click(retry);await flush();expect(reads).toHaveLength(2);
    const malicious=good(base,"PRIVATE@KEY");await finish(1,200,malicious);expect(text(host)).toContain("unavailable");expect(text(host)).not.toMatch(/PRIVATE@KEY|raw internal error/);
    click(host.querySelector("button")!);await flush();await finish(2,200,good(base,"RECOVERED"));expect(text(host)).toContain("RECOVERED");
    expect(new Set(reads.map(r=>r.url)).size).toBe(1);
  });
});
