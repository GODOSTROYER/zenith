import { describe,expect,it } from "vitest";
import {environmentTargetEvidence} from "@/lib/view/environment-target-evidence";
const account={id:"product-a",workspaceId:"team-a",label:"Portfolio 123456789012",region:"us-east-1",provider:"aws",status:"healthy",
  createdAt:"2026-12-01T00:00:00.000Z"} as const;
const base={env:{id:"env-one",projectId:"p-one",connectionId:"product-a"},workspaceId:"team-a",projectId:"p-one",
  projectSlug:"site",connections:[account],connectionsLoaded:true,now:Date.parse("2026-12-22T09:30:00.000Z")};
describe("scoped environment target evidence",()=>{
 it("uses a saved matching connection only; a healthy label with no time proves no check or serving URL",()=>{
   expect(environmentTargetEvidence(base)).toEqual({state:"unproven",label:"Portfolio •••• 9012",region:"us-east-1",providerId:"aws",
     href:"/p/site/cloud-accounts/health/product-a?env=env-one"});
   expect(environmentTargetEvidence({...base,connectionsLoaded:false})).toEqual({state:"loading"});
 });
 it("rejects missing/foreign project or workspace, duplicate rows and unsafe target link segments",()=>{
   expect(environmentTargetEvidence({...base,projectId:undefined})).toEqual({state:"unscoped"});
   expect(environmentTargetEvidence({...base,projectId:"p-else"})).toEqual({state:"unscoped"});
   expect(environmentTargetEvidence({...base,workspaceId:"team-b"})).toEqual({state:"missing"});
   expect(environmentTargetEvidence({...base,connections:[account,{...account,label:"private"}]})).toEqual({state:"unscoped"});
   expect(environmentTargetEvidence({...base,projectSlug:"../private"}).href).toBeUndefined();
   expect(environmentTargetEvidence({...base,env:{...base.env,connectionId:"../private"}})).toEqual({state:"missing"});
   expect(environmentTargetEvidence({...base,connections:[account,{...account,workspaceId:"team-b",label:"private"}]}).label).toBe("Portfolio •••• 9012");
 });
 it("requires a credible past time and a matching outcome; a recorded check remains history",()=>{
   const exact="2026-12-15T12:00:00.000Z";
   expect(environmentTargetEvidence({...base,connections:[{...account,lastCheckedAt:exact}]})).toMatchObject({state:"checked",checkedAt:exact});
   for(const lastCheckedAt of ["", "yesterday", "2027-02-30T12:00:00Z","2026-12-24T00:00:00Z","2026-11-15T00:00:00Z","2026-12-15"])
     expect(environmentTargetEvidence({...base,connections:[{...account,lastCheckedAt}]})).toMatchObject({state:"unproven"});
   expect(environmentTargetEvidence({...base,connections:[{...account,status:"connecting",lastCheckedAt:exact}]})).toMatchObject({state:"unproven"});
   expect(environmentTargetEvidence({...base,connections:[{...account,status:"degraded",lastCheckedAt:exact}]})).toMatchObject({state:"attention",checkedAt:exact});
   const revoked=environmentTargetEvidence({...base,connections:[{...account,revokedAt:exact,lastCheckedAt:exact}]});
   expect(revoked.state).toBe("revoked");expect(revoked.checkedAt).toBeUndefined();
 });
 it("does not expose an identifier-shaped label, raw provider diagnostic, locator or permission",()=>{
   const c={...account,label:"arn:aws:iam::123456789012:role/PRIVATE_ROLE",region:"https://private.example",permissions:["privilege"],lastCheckMessage:"PRIVATE_KEY"};
   const out=environmentTargetEvidence({...base,connections:[c]});expect(out.label).toBe("Saved connection");expect(out.region).toBeUndefined();
   expect(JSON.stringify(out)).not.toMatch(/PRIVATE_|privilege|123456789012|private.example/);
 });
});
