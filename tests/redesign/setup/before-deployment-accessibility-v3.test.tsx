import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { InfrastructureReview } from "@/app/(product)/p/[slug]/setup/github/infrastructure-review";
import { emptyManifest } from "@/lib/domain/types";
import { importInspectionResponse } from "@/lib/sources/github/import-inspection";
import type { SourceInspection } from "@/lib/sources/github/inspect";
import type { SourcePlan } from "@/lib/analysis/summary";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const c = { root:"", strategy:"dockerfile", needsDockerfile:false, dockerfile:"Dockerfile", confidence:"high", note:"" } as const;
const branch = "portfolio-branch";
const base: SourceInspection = {
  owner:"acme", repo:"web", repositoryId:7, bindingId:"grant", bindingVersion:1,
  commitSha:"a".repeat(40), viaBinding:true, monorepo:false, truncated:false,
  buildSource:{repo:"acme/web",ref:"a".repeat(40),dockerfile:"Dockerfile",contextDir:"",contextDigest:"b".repeat(64)},
  execution:"static_only", candidates:[c], selected:c, unknowns:[],
  plan:{ root:"", multiApp:false, needsAppChoice:false, apps:[], services:[], datastores:[], envVars:[], builds:[], migrations:[], risks:[], unknowns:[] },
};
let root: Root | undefined;
let host: HTMLDivElement | undefined;
afterEach(() => { if(root) act(() => root!.unmount()); host?.remove(); root=undefined; host=undefined; });

async function mounted(plan: Partial<SourcePlan>) {
  const result=await importInspectionResponse({...base,plan:{...base.plan,...plan}},{projectId:"project",branch,manifest:emptyManifest()});
  host=document.createElement("div"); document.body.append(host); root=createRoot(host);
  await act(async()=>root!.render(<InfrastructureReview result={result} branch={branch} root="" identity="import" buildDetail="Static build file detected."/>));
  const heading=[...host.querySelectorAll<HTMLElement>("details > summary")].find(h=>h.textContent?.includes("Before deployment"));
  expect(heading,"readable native disclosure").toBeDefined();
  const summary=heading!,details=summary.closest("details")!;
  expect(details.open).toBe(false);
  const count=(summary.getAttribute("aria-label")||summary.textContent||"").replace(/\s+/g," ").trim();
  summary.focus();
  await act(async()=>summary.click());
  expect(details.open).toBe(true);
  expect(document.activeElement).toBe(summary);
  expect(details.querySelector("input,select,textarea")).toBeNull();
  expect([...details.querySelectorAll("button,a")].some(el=>/deploy now|mark.*done|mark.*complete/i.test(el.textContent||""))).toBe(false);
  return {details,count};
}
describe("before-deployment disclosure semantics",()=>{
  it("explains an empty scoped set without declaring the application deployment-ready",async()=>{
    const {details,count}=await mounted({services:[{root:"",name:"web",kind:"web",port:8080,healthPath:"/health",confidence:"high"}]});
    expect(count).toMatch(/no open checks|0 checks/i);
    expect(details.textContent).toMatch(/no open setup checks detected/i);
    expect(details.querySelectorAll("li")).toHaveLength(0);
    expect(details.textContent).not.toMatch(/ready to deploy|all checks passed/i);
  });
  it("names one unchecked health setting in the singular alongside a specific next step",async()=>{
    const {details,count}=await mounted({services:[{root:"",name:"web",kind:"web",port:8080,confidence:"high"}]});
    expect(count).toMatch(/\b1 check\b/i);
    expect(details.querySelectorAll("li")).toHaveLength(1);
    expect(details.querySelector("li")?.textContent).toMatch(/health/i);
  });
  it("a mixed source review labels only the number of actual text-based checks, never raw detector input",async()=>{
    const {details,count}=await mounted({
      services:[{root:"",name:"web",kind:"web",confidence:"high"}],
      datastores:[{root:"",kind:"postgres",supportedInV1:true}],
      unknowns:["Confirm the database owner.","PRIVATE-SOURCE-FRAGMENT"],
      risks:["PRIVATE-SOURCE-FRAGMENT"],
    });
    const n=Number(/\b(\d+)\s+checks?\b/i.exec(count)?.[1]);
    expect(n).toBeGreaterThan(1);
    expect(details.querySelectorAll("li").length).toBe(n);
    expect(details.textContent).not.toContain("PRIVATE-SOURCE-FRAGMENT");
    expect(details.textContent).toMatch(/database|data service|PostgreSQL/i);
    expect(details.textContent).toMatch(/Set in draft|Verify before deploy/i);
    expect(details.textContent).not.toMatch(/ready to deploy|all checks passed/i);
  });
});
