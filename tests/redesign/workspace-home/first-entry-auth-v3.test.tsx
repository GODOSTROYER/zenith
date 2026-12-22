import { afterEach, describe, it, expect, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ShellData } from "@/components/shell/shell-context";
const current=vi.hoisted(()=>({shell:null as ShellData|null}));
vi.mock("@/components/shell/shell-context",()=>({useShellOptional:()=>current.shell}));
import { ImportGithubButton, NewProjectButton, workspaceFirstEntryAccess as access } from "@/app/(product)/overview/new-project-button";
let root:Root|undefined, host:HTMLElement|undefined;
afterEach(()=>{if(root)act(()=>root!.unmount());root=undefined;host?.remove();current.shell=null;});
const make=(boot:Record<string,unknown>={},extra:Record<string,unknown>={})=>({boot:{workspace:{id:"team"},role:"admin",auth:{configured:true},user:{id:"person"},...boot},
  loading:false,error:undefined,catalog:[],refresh:vi.fn(),...extra} as unknown as ShellData);
describe("first project entry authority is not a GitHub grant",()=>{
  it("matches only explicitly identified workspace+user roles; malformed, stale and missing data cannot create",()=>{
    for(const role of ["viewer","editor","admin"])expect(access(make({role}),"team").state).toBe(role);
    expect(access(make(),"other").state).toBe("unavailable");
    const key=access(make(),"team").identityKey;
    expect(typeof key).toBe("string");expect(access(make({user:{id:"other"}}),"team").identityKey).not.toBe(key);
    expect(access(make(),"other").identityKey).toBeUndefined();expect(access(make({},{error:{status:503}}),"team").identityKey).toBe(key);
    expect(access(make({user:undefined})).state).toBe("unavailable");expect(access(make({workspace:{id:""}})).state).toBe("unavailable");
    expect(access(make({role:null})).state).toBe("denied");expect(access(make({role:"owner"})).state).toBe("unavailable");
    expect(access(null)).toEqual({state:"unavailable"});expect(access(make({}, {loading:true}))).toMatchObject({state:"checking"});
  });
  it("requires server-attested local opt-in and never substitutes it for a hosted session or selected workspace",()=>{
    const demo=(role:unknown)=>make({user:null,auth:{configured:false,localDemo:true},role});
    expect(access(demo(null),"team").state).toBe("admin");expect(access(demo("viewer"),"team").state).toBe("viewer");
    expect(access(demo("admin"),"else").state).toBe("unavailable");
    for(const boot of [{user:null,auth:{configured:false}},{user:{id:"person"},auth:{configured:false,localDemo:true}},
      {user:{id:"person"},auth:{configured:true,localDemo:true}}])expect(access(make(boot)).state).toBe("unavailable");
    expect(access(make({user:null,auth:{configured:true},role:null}))).toEqual({state:"denied",signInHref:"/login?next=%2Foverview"});
  });
  it("uses the actual single-flight recovery only for unavailable reads; no cached editor/admin on denial or failure",async()=>{
    const reload=vi.fn(async()=>true),refresh=vi.fn();
    const denied=access(make({}, {error:{status:403,message:"private"},reload,refresh}));
    expect(denied).toEqual({state:"denied"});expect(access(make({}, {error:{status:401}})).signInHref).toBe("/login?next=%2Foverview");
    const down=access(make({}, {error:{status:503,message:"private"},reload,refresh}));expect(down.state).toBe("unavailable");
    down.retry?.();expect(reload).toHaveBeenCalledTimes(1);expect(refresh).not.toHaveBeenCalled();expect(JSON.stringify(down)).not.toMatch(/private|admin/);
  });
  it("actual shared CTAs remove links synchronously on loss of actor or workspace and never manufacture a source mutation",()=>{
    host=document.createElement("div");document.body.appendChild(host);root=createRoot(host);
    const paint=(s:ShellData)=>{current.shell=s;act(()=>root!.render(<><NewProjectButton expectedWorkspaceId="team" label="Create a project"/><ImportGithubButton expectedWorkspaceId="team" label="Start GitHub import"/></>));};
    paint(make());expect([...host.querySelectorAll("a")].map(a=>[a.textContent,a.getAttribute("href")])).toEqual([["Create a project","/projects/new"],["Start GitHub import","/projects/new?source=github"]]);
    paint(make({role:"editor"}));expect(host.querySelectorAll("a")).toHaveLength(1);
    for(const s of [make({role:"viewer"}),make({workspace:{id:"other"}}),make({user:null}),make({},{error:{status:500}})]){
      paint(s);expect(host.querySelectorAll("a")).toHaveLength(0);expect(host.querySelectorAll("button:disabled")).toHaveLength(2);
    }
  });
});
