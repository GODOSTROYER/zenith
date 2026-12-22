import { createHash, webcrypto } from "node:crypto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Service } from "@/lib/domain/types";
import { ReviewRepositoryChecks } from "@/app/(product)/p/[slug]/setup/review/repository-checks";

const sha="a".repeat(40), digest="b".repeat(64);
const id="git-"+createHash("sha256").update(JSON.stringify(["p","b","trunk","apps/web"])).digest("hex").slice(0,32);
const service: Service = { id, name:"web", kind:"web", source:{type:"git",repo:"https://github.com/acme/site",ref:sha,
  dockerfile:"apps/web/Dockerfile",contextDir:"apps/web",contextDigest:digest}, size:"small", replicas:1, env:[], ownership:"managed"};
const attachment = {projectId:"p",bindingId:"b",repositoryId:7,repository:"acme/site",ref:"trunk",root:"apps/web",contextDir:"apps/web",version:4,revoked:false};
const result = {viaBinding:true,bindingId:"b",repositoryId:7,owner:"acme",repo:"site",commitSha:sha,
  buildSource:{repo:"acme/site",ref:sha,contextDigest:digest,contextDir:"apps/web",dockerfile:"apps/web/Dockerfile"},unknowns:[],truncated:false,
  importConfiguration:{state:"ready",serviceId:id,rows:[]},reviewChecks:{draftChecked:true,reasons:[],service:{hasHealthPath:true,hasPort:true,boundKinds:[]}},
  plan:{needsAppChoice:false,root:"apps/web",envVars:[],apps:[],builds:[],migrations:[],risks:[],unknowns:[],
    services:[{name:"web",kind:"web",root:"apps/web"}],datastores:[{kind:"mongodb",root:"apps/web",supportedInV1:false}]} };
const ok=(x:unknown)=>new Response(JSON.stringify(x),{headers:{"Content-Type":"application/json"}});
function fixture({grantChanged=false,replacement=false,draftChanged=false,denied=false}: {grantChanged?:boolean;replacement?:boolean;draftChanged?:boolean;denied?:boolean} = {}) {
  const calls:string[]=[]; let sourceReads=0;
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", vi.fn(async(input:RequestInfo|URL, init?:RequestInit)=>{
    expect(init?.method ?? "GET").toBe("GET");
    expect(new Headers(init?.headers).get("x-zenith-workspace")).toBe("w");
    const url=new URL(String(input),"http://localhost"),path=url.pathname;calls.push(path);
    if (denied) return new Response("{}",{status:403});
    if(path.endsWith("/project-source")){
      expect(url.searchParams.get("projectId")).toBe("p");sourceReads++;
      const version=replacement && sourceReads>1?5:4;
      return ok({version,source:{...attachment,version}});
    }
    if(path.endsWith("/inspect")){
      expect(Object.fromEntries(url.searchParams)).toMatchObject({importProject:"p",importBranch:"trunk",accessKind:"installed",repository:"acme/site",
        ref:sha,root:"apps/web",contextDir:"apps/web"});
      return ok(grantChanged?{...result,bindingId:"a-new-binding"}:draftChanged?{...result,reviewChecks:{draftChecked:false,reasons:[]}}:result);
    }
    throw Error("Unexpected local route: "+path);
  }));
  return calls;
}
let root:Root|undefined, host:HTMLDivElement|undefined;
async function render(admin=true, draftHash="45"){if(!host){host=document.createElement("div");document.body.append(host);root=createRoot(host);}
  await act(async()=>{root!.render(<ReviewRepositoryChecks workspaceId="w" projectId="p" environmentId="e" draftHash={draftHash} services={[service]} admin={admin}/>);});
  return host;
}
async function open(){
  await act(async()=>{host!.querySelector("summary")!.click();});
  await vi.waitFor(()=>expect(host!.textContent).toMatch(/outstanding check|not checked\./i));
}
afterEach(()=> {if(root)act(()=>root!.unmount());host?.remove();root=undefined;host=undefined;vi.unstubAllGlobals();});
describe("Advisory Repository checks on Review changes",()=>{
  it("waits for opening, reads the exact persisted SHA, and lists only outstanding work",async()=>{
    const calls=fixture();await render();expect(calls).toEqual([]);
    await open();
    expect(calls.map(s=>s.split("/").at(-1))).toEqual(["project-source","inspect","project-source"]);
    expect(host!.textContent).toMatch(/1 outstanding check/i);expect(host!.textContent).toContain("Connect external MongoDB");
    expect(host!.textContent).not.toContain("Health check");expect(host!.textContent).toMatch(/checked at/i);
    await render(true,"changed-hash");expect(host!.querySelector("details")!.open).toBe(false);
    expect(host!.textContent).not.toContain("Connect external MongoDB");
  });
  it.each([{grantChanged:true},{replacement:true},{draftChanged:true},{denied:true}])("does not claim a valid comparison after access/source changed: %o",async options=>{
    fixture(options);await render();await open();
    expect(host!.textContent).toMatch(/not checked\./i);expect(host!.textContent).not.toContain("Connect external MongoDB");
    expect(host!.textContent).not.toMatch(/checked at/i);
  });
  it("non-admin review has no GitHub request or misleading safe state",async()=>{
    const calls=fixture();await render(false);await open();
    expect(calls).toEqual([]);expect(host!.textContent).toMatch(/workspace admin/i);
  });
});
