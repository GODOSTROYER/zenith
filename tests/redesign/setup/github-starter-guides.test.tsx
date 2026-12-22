import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import Samples from "@/app/samples/page";
import Directory from "@/app/samples/railway/page";
import Starters from "@/app/samples/starters/page";
import NewProjectPage from "@/app/(product)/projects/new/page";
import { NewProjectForm } from "@/app/(product)/projects/new/new-project-form";
import { GITHUB_PROJECT_IMPORT_HREF } from "@/lib/view/setup-github";
import { githubStarterGuide, GITHUB_STARTER_GUIDES_HREF, starterGuideIds, starterImportHandoff } from "@/lib/templates/github-starter-recipes";
import { externalRecipePresentation } from "@/lib/view/external-connection-recipes";

const admitted=vi.hoisted(()=>vi.fn(async()=>{}));
vi.mock("@/lib/waitlist/enforcement",()=>({ requireProductPageAccess: admitted }));
afterEach(()=>{ admitted.mockReset(); vi.unstubAllGlobals(); });
function html(el:ReactNode) {
  const root=document.createElement("div"); root.innerHTML=renderToStaticMarkup(el); return root;
}
const denyIO=()=>{const io=vi.fn(()=>{throw Error("No outbound call belongs in starter guidance");});vi.stubGlobal("fetch",io);return io;};

describe("source-first GitHub guides",()=>{
  it("uses exactly five original checklists; profiles describe intended dependencies and never authorize a release",()=>{
    expect(starterGuideIds).toEqual(["express-postgres","fastapi","vite-react","django-postgres","nextjs-prisma"]);
    const guides=starterGuideIds.map(githubStarterGuide);
    for(const guide of guides){
      const l=guide.exampleLayout;
      expect(l.dockerfile).toBe(l.root==="." ? "Dockerfile" : l.root+"/Dockerfile");
      expect(l.context).toBe(".");
      if(guide.data.kind==="existing-postgresql"){
        expect(guide.data.owner).toBe("customer");
        for(const profile of guide.data.profilesToQualify){
          expect(externalRecipePresentation(profile)).toMatchObject({family:"postgres",statusLabel:"Requires qualification"});
        }
        expect(guide.data.profilesToQualify).not.toContain("postgres-transaction-pooler");
      }
    }
    expect(guides.map(x=>x.data.kind)).toEqual(["existing-postgresql","none-in-this-guide","none-in-this-guide","existing-postgresql","existing-postgresql"]);
    expect(guides[0].data).toMatchObject({profilesToQualify:["postgres-direct"]});
    expect(guides.map(x=>x.limit)).toEqual(["separate-qualification","separate-qualification","static-alone-not-supported","detected-migrations-held","detected-migrations-held"]);
    expect(starterImportHandoff).toEqual({href:GITHUB_PROJECT_IMPORT_HREF,source:"existing-github-app-repository",intendedProcess:"one-http-service",step:"review-before-adding-to-draft"});
    expect(JSON.stringify(guides)).not.toMatch(/https?:\/\/|postgres(?:ql)?:\/\/|repositoryId|bindingVersion|manifestFactory|projectId|imageDigest|commitSha/);
  });
  it("matches the sole example’s checked-in location, build inputs and route declarations, not a live release",()=>{
    const guide=githubStarterGuide("express-postgres"), sample=guide.sourceExample!;
    expect(starterGuideIds.filter(id=>githubStarterGuide(id).sourceExample)).toEqual(["express-postgres"]);
    expect(sample.folder).toBe("examples/github/express-postgres");
    const file=(name:string)=>readFileSync(resolve(process.cwd(),sample.folder,name),"utf8");
    const pkg=JSON.parse(file("package.json")), lock=JSON.parse(file("package-lock.json"));
    expect(pkg.dependencies).toEqual({express:"5.3.0",postgres:"3.4.7"});
    expect(lock.packages[""].dependencies).toEqual(pkg.dependencies);
    for(const dep of Object.keys(pkg.dependencies))expect(lock.packages["node_modules/"+dep].version).toBe(pkg.dependencies[dep]);
    const docker=file("Dockerfile");expect(docker).toMatch(/^FROM node:22-alpine@sha256:[a-f0-9]{64}/m);
    expect(docker).toMatch(/RUN npm ci --omit=dev/);expect(docker).toContain("EXPOSE 8080");
    for(const v of sample.draftVariables)expect(docker).toContain(v);
    expect(file("server.mjs")).toContain("process.env."+sample.versionedSecret);
    const app=file("app.mjs");expect(app).toContain("'/healthz'");expect(app).toContain("'/db/sample'");
    const q=file("sample.mjs");expect(q).toContain("sql.begin('read only'");expect(q).toContain("pg_catalog.current_database()");
    expect(guide.runtimeCheck).toContain("does not prove access to application tables");
  });
  it("discovers the same first-party guides from both existing sample architectures and external listings without prefetching or taking an action",async()=>{
    const io=denyIO();
    for(const page of [Samples,Directory]){
      const dom=html(await page());
      const link=dom.querySelector('a[href="'+GITHUB_STARTER_GUIDES_HREF+'"]');
      expect(link?.textContent).toMatch(/GitHub starter guides/);
      expect(link?.hasAttribute("download")).toBe(false);
    }
    expect(admitted).toHaveBeenCalledTimes(2);expect(io).not.toHaveBeenCalled();
  });
  it("exposes one canonical repo setup handoff without a selected repo/recipe, and the actual destination opens the GitHub project-name step rather than executing import",async()=>{
    const io=denyIO();
    const dom=html(await Starters());
    expect(dom.querySelector("h1")?.textContent).toBe("GitHub starter guides");
    expect(dom.textContent).toContain("Bring your own repository");expect(dom.textContent).toContain("A workspace admin");
    expect(dom.textContent).toMatch(/branch and app folder.*Dockerfile and build context at the inspected commit/);
    expect(dom.textContent).toContain("GitHub sign-in alone does not grant access.");
    expect(dom.querySelectorAll('details[name="github-starter"]')).toHaveLength(5);
    expect(dom.textContent).toContain("whole repository archive before inspecting an app folder");expect(dom.querySelectorAll("details[open]")).toHaveLength(1);
    const cta=Array.from(dom.querySelectorAll("a")).find(a=>a.textContent==="Open GitHub setup for my repository");
    expect(cta?.getAttribute("href")).toBe(GITHUB_PROJECT_IMPORT_HREF);
    const href=new URL(cta!.getAttribute("href")!,"https://zenith.invalid");
    expect(href.pathname).toBe("/projects/new");expect([...href.searchParams.entries()]).toEqual([["source","github"]]);
    const target=await NewProjectPage({ searchParams:Promise.resolve({source:href.searchParams.get("source")!}) });
    expect(target.type).toBe(NewProjectForm);expect(target.props.githubImport).toBe(true);
    expect(new Set(Array.from(dom.querySelectorAll("a")).map(a=>a.getAttribute("href")))).toEqual(new Set(["/samples","/samples/railway/connections#postgres",GITHUB_PROJECT_IMPORT_HREF]));
    expect(dom.querySelector("form,button,input,select,textarea,a[download],script,iframe")).toBeNull();
    expect(admitted).toHaveBeenCalledTimes(1);expect(io).not.toHaveBeenCalled();
  });
  it("answers app-specific release limits rather than treating a closed disclosure as readiness",async()=>{
    const io=denyIO();const dom=html(await Starters());
    const item=(id:string)=>{const el=dom.querySelector<HTMLDetailsElement>("details#"+id)!;el.open=true;return el;};
    const express=item("express-postgres");expect(express.textContent).toMatch(/direct PostgreSQL hostname over TLS.*does not assume pooling/);
    expect(express.textContent).toContain("You own the database and backups");expect(express.textContent).toContain("copy just examples/github/express-postgres into a small GitHub repository you control");
    expect(express.textContent).toContain("Select its root (.) in GitHub setup. Don’t import the Zenith monorepo.");
    expect(express.querySelector("a[href*=express-postgres]")).toBeNull();
    expect(express.textContent).toMatch(/Source only.*NODE_ENV=production.*PORT=8080.*Declare DATABASE_URL by name only/);
    expect(express.textContent).toContain("Project Variables are shared. Don’t enter a production credential there.");
    for(const id of ["express-postgres","django-postgres","nextjs-prisma"])expect(item(id).textContent).toContain("This guide doesn’t enroll an environment-specific value.");
    expect(express.textContent).toContain("does not prove access to application tables");
    expect(item("fastapi").textContent).toContain("without development reload");
    const vite=item("vite-react");expect(vite.textContent).toMatch(/not a CDN.*static-only result cannot be added/i);expect(vite.querySelector("a")).toBeNull();
    for(const id of ["django-postgres","nextjs-prisma"]){
      const g=item(id);expect(g.textContent).toMatch(/beta blocks release when inspection finds a migration/);
      expect(g.textContent).toContain("rolling back app code does not restore database data.");expect(g.querySelector("a")?.getAttribute("href")).toBe("/samples/railway/connections#postgres");
    }
    expect(io).not.toHaveBeenCalled();
  });
  it("does not present even local starter guidance before the existing product access check succeeds",async()=>{
    const io=denyIO();admitted.mockRejectedValueOnce(new Error("Admission required"));
    await expect(Starters()).rejects.toThrow("Admission required");expect(io).not.toHaveBeenCalled();
  });
});
