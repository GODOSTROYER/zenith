import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { blueprints } from "@/lib/blueprints";
import { sampleCatalog } from "@/app/samples/catalog";
import SampleProjectsPage from "@/app/samples/page";
import { captureReviewFragment } from "../capture-review-fragment";

const auth = vi.hoisted(()=>vi.fn(async()=>{}));
vi.mock("@/lib/waitlist/enforcement",()=>({requireProductPageAccess:auth}));
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();auth.mockReset();});
const dom=(node:ReactNode)=>{const root=document.createElement("div");root.innerHTML=renderToStaticMarkup(node);return root;};
describe("workspace catalog is a no-commitment read",()=>{
  it("renders all current first-party blueprints with verifiable example topology, not live records or prices",()=>{
    const list=sampleCatalog();
    expect(new Set(list.map(p=>p.id))).toEqual(new Set(blueprints.map(b=>b.id)));
    for(const p of list) {
      const b=blueprints.find(b=>b.id===p.id)!;const original=b.manifestFactory("probe");
      expect(p.name).toBe(b.name);expect(p.services).toBe(original.services.length);
      expect(p.resources).toBe(original.resources.length);expect(p.routes).toBe(original.routes.length);
      expect(p.path.length+p.other.length).toBe(p.services+p.resources);
    }
    expect(list[0]).toMatchObject({id:"static-api",linked:true,services:2,resources:1,routes:1,
      path:[{name:"Static frontend"},{name:"API"},{name:"Postgres"}]});
    expect(list.find(p=>p.id==="local-resources")).toMatchObject({linked:false,services:0,resources:2,routes:0});
    expect(JSON.stringify(list)).not.toMatch(/zenith\.app|DATABASE_URL|localhost|monthlyUsd|\d{4}-\d\d-/);
  });
  it("renders the actual admitted page, browses accordions with no requests, and separates setup as a deliberate new navigation",async()=>{
    const io=vi.fn(()=>{throw new Error("No external, provider or tenant data belongs on this catalog");});vi.stubGlobal("fetch",io);
    const e=dom(await SampleProjectsPage());
    expect(auth).toHaveBeenCalledTimes(1);
    expect(e.querySelector("h1")?.textContent).toBe("Explore sample projects");
    const cards=Array.from(e.querySelectorAll("details"));expect(cards.length).toBe(blueprints.length);
    expect(cards.filter(c=>c.open)).toHaveLength(1);expect(cards[0].querySelector("summary")?.textContent).toContain("Static site + API");
    expect(cards[0].textContent).toMatch(/Static frontend.*depends on.*API.*depends on.*Postgres/);
    for(const card of cards) expect(card.querySelector("summary")).not.toBeNull();
    const local=cards.find(c=>c.querySelector("summary")?.textContent?.includes("Local resources starter"))!;
    expect(local.textContent).toContain("No route in this sample");expect(local.textContent).not.toContain("depends on");
    expect(Array.from(e.querySelectorAll("a")).map(a=>[a.textContent?.trim(),a.getAttribute("href")])).toEqual([
      ["Back to workspace","/overview"],["Explore GitHub starter guides","/samples/starters"],["Browse Railway templates","/samples/railway"],["Set up a sample","/onboarding?step=2"],
    ]);
    expect(e.textContent).toContain("Setup requires a workspace and provider.");
    expect(e.querySelectorAll('form,input,iframe,script,a[download],[role="button"]')).toHaveLength(0);
    expect(io).not.toHaveBeenCalled();
    captureReviewFragment("workspace-onboarding-samples",e);
    const other=cards.find(c=>c.querySelector("summary")?.textContent?.includes("API + worker"))!;
    other.open=true;
    expect(other.textContent).toContain("worker processes them");expect(io).not.toHaveBeenCalled();
  });
  it("enforces the product admission check before even reading the static catalog",async()=>{
    const runFactory=vi.spyOn(blueprints[0],"manifestFactory");
    auth.mockRejectedValueOnce(new Error("Admission required"));
    await expect(SampleProjectsPage()).rejects.toThrow("Admission required");expect(runFactory).not.toHaveBeenCalled();
  });
});
