import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChooseStep } from "@/app/(product)/p/[slug]/setup/github/choose-step";
import { setupGithubModel } from "@/lib/view/setup-github";
import { importInspectionResponse } from "@/lib/sources/github/import-inspection";
import type { SourceInspection } from "@/lib/sources/github/inspect";
import { emptyManifest } from "@/lib/domain/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { push,run }=vi.hoisted(()=>({push:vi.fn(),run:vi.fn()}));
vi.mock("next/navigation",()=>({useRouter:()=>({push}),usePathname:()=>"/p/portfolio/setup/github",useSearchParams:()=>new URLSearchParams("step=choose")}));
vi.mock("@/components/shell/project-context",()=>{const scoped={project:{id:"project",slug:"portfolio",workspaceId:"ws"},selectedEnvId:"preview"};return {useProjectData:()=>scoped,useProjectDataOptional:()=>scoped};});
vi.mock("@/components/screens/use-run-action",()=>({useRunAction:()=>({run})}));

const sha="e".repeat(40);
const binding={bindingId:"b",version:1,state:"connected" as const,owner:"acme",repo:"web",repositoryId:7};
const model=setupGithubModel({role:"admin",authConfigured:true,requestedStep:"choose",binding:{status:"ready",appConfigured:true,bindings:[binding]}});
const candidate={root:"",strategy:"dockerfile",dockerfile:"Dockerfile",needsDockerfile:false,confidence:"high",note:""} as const;
const info:SourceInspection={...binding,bindingVersion:1,viaBinding:true,commitSha:sha,
  candidates:[candidate],selected:candidate,monorepo:false,truncated:false,execution:"static_only",unknowns:[],
  buildSource:{repo:"acme/web",ref:sha,dockerfile:"Dockerfile",contextDir:"",contextDigest:"b".repeat(64)},
  plan:{root:"",apps:[],multiApp:false,needsAppChoice:false,services:[{name:"web",kind:"web",root:"",port:8080,healthPath:"/health",confidence:"high",startCommand:"SYNTHETIC_COMMAND_NOT_FOR_SCREEN"},
    {name:"queueworker",kind:"worker",root:"",confidence:"high",startCommand:"SYNTHETIC_WORKER_COMMAND"}],
    datastores:[{kind:"postgres",root:"",supportedInV1:true},{kind:"mongodb",root:"",supportedInV1:false}],
    envVars:[],migrations:[],builds:[],risks:[],unknowns:[]}};
let node:HTMLDivElement|undefined,root:Root|undefined;
afterEach(()=>{if(root)act(()=>root!.unmount());node?.remove();node=undefined;root=undefined;vi.unstubAllGlobals();push.mockReset();run.mockReset();});

async function mount() {
  const inspect=await importInspectionResponse(info,{branch:"main",projectId:"project",manifest:emptyManifest()});
  vi.stubGlobal("fetch",vi.fn(async(raw:RequestInfo|URL,init?:RequestInit)=>{
    expect(init?.method??"GET").toBe("GET");
    const u=new URL(String(raw),"http://localhost");let body:unknown;
    if(u.pathname.endsWith("/project-source"))body={source:null,version:0};
    else if(u.pathname.endsWith("/branches"))body={branches:[{name:"main",protected:false,commitSha:sha}],defaultBranch:"main",nextCursor:null};
    else if(u.pathname.endsWith("/inspect"))body=inspect;
    else throw Error("Unexpected fixture read: "+u.pathname);
    return new Response(JSON.stringify(body),{headers:{"content-type":"application/json"}});
  }));
  node=document.createElement("div");document.body.append(node);root=createRoot(node);
  await act(async()=>root!.render(<ChooseStep model={model} back="/p/portfolio" onCancel={()=>{}} addRepositoryHref="/p/portfolio/setup/github" reviewHref="/p/portfolio/setup/review"/>));
  const summary=[...node.querySelectorAll<HTMLElement>("summary")].find(el=>el.textContent?.startsWith("Runtime & dependencies"));
  expect(summary).toBeDefined();const details=summary!.closest("details")!;
  await act(async()=>summary!.click());expect(details.open).toBe(true);
  return {details,summary:summary!};
}
const norm=(s:string|null|undefined)=>(s??"").replace(/\s+/g," ").trim();
describe("runtime inspection assistive markup uses the actual scoped import",()=>{
  it("names other services and dependencies separately; pairs the runtime/health evidence with draft facts",async()=>{
    const {details,summary}=await mount();
    const lists=[...details.querySelectorAll<HTMLElement>('ul, ol, [role="list"]')];
    const byName=(re:RegExp)=>lists.find(el=>re.test(el.getAttribute("aria-label")??el.ownerDocument.getElementById(el.getAttribute("aria-labelledby")??"")?.textContent??""));
    const other=byName(/other detected services/i),deps=byName(/detected dependencies/i);
    expect(other?.textContent).toContain("queueworker");
    expect(other?.textContent).toMatch(/not imported|not staged|not added/i);
    expect(deps?.querySelectorAll("li")).toHaveLength(2);
    expect(deps?.textContent).toMatch(/PostgreSQL/i);
    expect(deps?.textContent).toMatch(/MongoDB/i);
    expect(deps?.textContent).toMatch(/external/i);
    const facts=norm(details.textContent);
    for(const label of ["Detected port","Draft port","Detected health","Draft health"]) expect(facts).toContain(label);
    expect(facts).not.toMatch(/SYNTHETIC_(?:WORKER_)?COMMAND/);
    const summaryName=norm(summary.getAttribute("aria-label")??summary.textContent);
    expect(summaryName).toMatch(/1 web service/i);
    expect(summaryName).toMatch(/2 data types/i);
    expect(summaryName).toMatch(/draft port:?\s*3000/i);
  });
  it("one native opt-in has a linked description and visibly updates the same draft port without a write",async()=>{
    const {details}=await mount();
    const toggles=details.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(toggles).toHaveLength(1);const toggle=toggles[0];
    expect(toggle.labels?.[0]?.textContent).toMatch(/Use detected port\s*8080/i);
    const refs=()=>norm((toggle.getAttribute("aria-describedby")??"").split(/\s+/).map(id=>document.getElementById(id)?.textContent??"").join(" "));
    expect(refs()).toMatch(/draft|port|3000/i);
    const effective=()=>norm(details.textContent).match(/Draft port\s*[:·]?\s*(\d{2,5})/i)?.[1];
    expect(effective()).toBe("3000");toggle.focus();
    await act(async()=>toggle.click());expect(toggle.checked).toBe(true);
    expect(effective()).toBe("8080");expect(document.activeElement).toBe(toggle);
    await act(async()=>toggle.click());expect(effective()).toBe("3000");
    expect(run).not.toHaveBeenCalled();expect(push).not.toHaveBeenCalled();
  });
});
