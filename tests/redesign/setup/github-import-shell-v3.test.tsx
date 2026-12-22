import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import Page from "@/app/(focused-import)/p/[slug]/setup/github/page";

const { admission } = vi.hoisted(() => ({admission: vi.fn(async () => {})}));
vi.mock("@/lib/waitlist/enforcement", () => ({requireProductPageAccess: admission}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("env=foreign"),
  usePathname: () => "/p/portfolio/setup/github", useRouter: () => ({push:vi.fn()}),
}));
let dispose: (() => void) | undefined;
afterEach(() => {dispose?.();dispose=undefined;vi.unstubAllGlobals();admission.mockClear();});

it("mounts the actual admitted import page without opening a full bootstrap/project or any project event stream", async()=>{
  const urls: string[] = [], streams: string[] = [];
  vi.stubGlobal("EventSource",class {constructor(url: string){streams.push(url);}close(){} addEventListener(){}});
  vi.stubGlobal("fetch", vi.fn(async (raw: RequestInfo | URL, init?: RequestInit)=>{
    const path = new URL(String(raw),"http://localhost").pathname; urls.push(path);
    expect(init?.method ?? "GET").toBe("GET");
    const reply = (v:unknown) => new Response(JSON.stringify(v),{headers:{"content-type":"application/json"}});
    if(path === "/api/projects/portfolio/github-import-scope") return reply({project:{id:"w-site",workspaceId:"w",name:"Portfolio",slug:"portfolio"},environmentIds:["env-one"],role:"admin",authConfigured:true});
    if(path === "/api/platform/v1/github/binding") return reply({bindings:[],appConfigured:true,nextCursor:null});
    throw Error("Unexpected import-scope fixture read: "+path);
  }));
  const host=document.createElement("div");document.body.append(host);const root=createRoot(host);
  dispose=()=>{act(()=>root.unmount());host.remove();};
  const page=await Page({params:Promise.resolve({slug:"portfolio"})});
  await act(async()=>{root.render(page);});
  await vi.waitFor(()=>{expect(host.textContent).toContain("Portfolio");expect(urls).toContain("/api/platform/v1/github/binding");});
  expect(admission).toHaveBeenCalledOnce();
  expect([...new Set(urls)].sort()).toEqual(["/api/platform/v1/github/binding","/api/projects/portfolio/github-import-scope"]);
  expect(streams).toEqual([]);
  expect(host.querySelector('header a[href^="/p/portfolio"]')?.getAttribute("href")).toBe("/p/portfolio?env=env-one");
});
