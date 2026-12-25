import { describe, expect, it } from "vitest";
import { catalogItems, filterCatalog, githubRepository, validExternalReference } from "@/lib/view/service-flows-catalog";
import { scopedDomain,validDomainName } from "@/lib/view/service-flows-domains";
import { checkHealthPath, healthPathChanged, healthPathUpdateInput } from "@/lib/view/service-flows-health";
import { serviceConfigDraft, serviceConfigInput, sourceResetWarning } from "@/lib/view/service-inspector-config";
import { previewEnvKeys } from "@/lib/view/service-env-preview";
import type { Service } from "@/lib/domain/types";

describe("service catalog and typed boundaries", () => {
 it("shows all sixteen design cards and never maps unsupported kinds to another real resource",()=>{
   expect(new Set(catalogItems.map(i=>i.id)).size).toBe(16);
   expect(filterCatalog("ALL","")).toHaveLength(16);
   expect(catalogItems.filter(i=>["mongodb","mysql","persistent-volume","supabase"].includes(i.id)).map(i=>i.mode)).toEqual(["preview","preview","preview","preview"]);
 });
 it("does not claim a public web service has private visibility",()=>{
  expect(catalogItems.find(i=>i.id==="private-api")?.mode).toBe("preview");
 });
 it("does not persist credential-bearing URLs in the draft",()=>{
  expect(validExternalReference("aws_db_instance.main")).toBe(true);
  expect(validExternalReference("postgres://user:fixture@localhost/db")).toBe(false);
  expect(githubRepository("https://github.com/example/app.git")).toBe("example/app");
  expect(githubRepository("owner/app")).toBe("owner/app");
  expect(githubRepository("https://fixture@github.com/example/app")).toBeNull();
 });
 it("combines keyword and category; unknown categories fall back to all",()=>{
   expect(filterCatalog("data"," RELATIONAL ").map(i=>i.id)).toEqual(["postgresql"]);
   expect(filterCatalog("storage","relational")).toEqual([]);
   expect(filterCatalog("obsolete","github").map(i=>i.id)).toEqual(["github-repository"]);
 });
 it("opens an unselected domain safely and only displays the requested claim",()=>{
   expect(scopedDomain(undefined,undefined,undefined,null)).toBeUndefined();
   expect(scopedDomain("domain-a",null,{id:"domain-b"})).toBeUndefined();
   expect(scopedDomain("domain-a",{id:"domain-a",state:"updated"},{id:"domain-a",state:"earlier"})).toEqual({id:"domain-a",state:"updated"});
 });
 it.each(["example.org","app.example.org","EXAMPLE.ORG","pr-34.dev.example.com"])("accepts hostname %s",s=>expect(validDomainName(s)).toBe(true));
 it.each(["","*.example.org","https://example.org","localhost","http://127.0.0.1","127.0.0.1","foo..test","-bad.example","example.org:5432","example.org/path"])("does not submit invalid hostname %s",s=>expect(validDomainName(s)).toBe(false));
 it("separates a custom health path from a URL and sends an explicit draft clear",()=>{
   expect(checkHealthPath(" /health ")).toEqual({ok:true,value:"/health"});expect(checkHealthPath("//host/check").ok).toBe(false);expect(checkHealthPath("").ok).toBe(false);expect(healthPathChanged("/health"," /health ")).toBe(false);
   expect(healthPathChanged("/health","")).toBe(true);
   expect(healthPathChanged(undefined,"")).toBe(false);
   expect(healthPathUpdateInput("svc"," ")).toEqual({serviceId:"svc",healthPath:null});
   expect(healthPathUpdateInput("svc","//not-a-path")).toBeNull();
 });
 it("only returns .env keys and inventory counts; never values",()=>{
   const out=previewEnvKeys("# a comment\r\n KEY = placeholder-one\r\nexport EXTRA=placeholder-two\nKEY=placeholder-three\n???\n");
   expect(out).toEqual({keys:["KEY","EXTRA"],unrecognised:1,duplicates:1});
   expect(JSON.stringify(out)).not.toContain("placeholder");
 });
 it("does not silently discard build context on source changes",()=>{
   const s:Service={id:"s",name:"api",kind:"web",port:4321,size:"small",replicas:1,env:[],ownership:"managed",source:{type:"git",repo:"org/api",ref:"main",dockerfile:"web/Dockerfile",contextDir:"web"}};
   const d=serviceConfigDraft(s);
   expect(serviceConfigInput(s,d)).toEqual({serviceId:"s"});
   // A branch change keeps them, so there is nothing to warn about; another repository resets them.
   expect(sourceResetWarning(s,serviceConfigInput(s,{...d,ref:"release"}))).toBeUndefined();
   expect(sourceResetWarning(s,{repo:"https://github.com/Org/api.git"})).toBeUndefined();
   const warning=sourceResetWarning(s,serviceConfigInput(s,{...d,repo:"org/other"}));
   expect(warning).toContain("web/Dockerfile"); expect(warning).toContain("build folder (web)");
 });
});
