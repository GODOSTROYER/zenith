/** Independent private source→two-mode held gate; no external calls. */
import {describe,it,expect} from "vitest";
import {act,createGithubSourceStore,db,draft,env,type Lane,installPrivateSourceFixture,lanes,project,sha,stageProductInputs,state,transportCalls,v1View} from "./private-source-entry.fixture";
import {seedNativeTwoModeGate,checkJoinedHeldGate} from "./held-intake.fixture";
import {readReviewedGithubSource} from "@/lib/sources/github/release-source-witness";
installPrivateSourceFixture();
describe("first beta · signed product HTTP from private source through the explicit hosted hold",()=>{
 it("keeps customer and managed intents, revoked access, and actual product writes separate with the same repo",async()=>{
   const SQL=state.sql!,s=createGithubSourceStore(SQL),issued=await stageProductInputs();
   const [a,b]=issued;expect(a.grant.bindingId).not.toBe(b.grant.bindingId);expect(a.observed.buildSource).toEqual(b.observed.buildSource);
   // Positive and negative read evidence use the same migrated DB and the draft authored by product HTTP.
   const nativeSource=async(l:Lane)=>{const service=v1View(project(l).workingManifest).services[0];if(service.source.type!=="git")throw Error("Expected inspected git service");
     return SQL.tx(tx=>readReviewedGithubSource(tx,{workspaceId:l.w,projectId:l.p,serviceId:service.id,source:service.source}));};
   for(const l of lanes){expect(await nativeSource(l)).toMatchObject({ok:true,witness:{workspaceId:l.w,projectId:l.p,commitSha:sha}});}
   await seedNativeTwoModeGate(SQL,issued.map(({l})=>({l,project:project(l),environment:env(l),connection:db().connections.find(c=>c.id===l.c&&c.workspaceId===l.w)!})));
   await checkJoinedHeldGate(SQL,a.l,b.l,async()=>{await s.revoke({workspaceId:a.l.w,actorId:a.l.actor,expectedVersion:a.grant.binding.version,bindingId:a.grant.bindingId});});
   expect(await nativeSource(a.l)).toMatchObject({ok:false});expect(await nativeSource(b.l)).toMatchObject({ok:true});
   const savedA=structuredClone(project(a.l).workingManifest);state.id=a.l.actor;const withheld=await act(a.l,"system.addService",draft(a.l,a.grant,a.observed));expect(withheld.status).toBe(409);
   expect(project(a.l).workingManifest).toStrictEqual(savedA);expect(await s.getBinding(b.l.w,{bindingId:a.grant.bindingId})).toBeUndefined();
   state.id=b.l.actor;const unaffected=await act(b.l,"system.addService",draft(b.l,b.grant,b.observed));expect(unaffected.status).toBe(200);
   expect(await unaffected.json()).toMatchObject({result:{ok:true}});expect(v1View(project(b.l).workingManifest).services).toHaveLength(1);
   expect(db().deployments).toHaveLength(0);expect(transportCalls()).toBe(0);
 },90000);
});
