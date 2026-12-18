import { describe, expect, it } from "vitest";
import { compareState, resolveComparePair, sourcePreview, wholePromotionReview } from "@/lib/view/env-recovery-compare";
import { incidentView, findAlertEvent } from "@/lib/view/env-recovery-incident";
import { buildRecoveryOptions, defaultRecoveryKind } from "@/lib/view/env-recovery-options";
import { emptyManifest, type AlertEvent, type Resource, type Service } from "@/lib/domain/types";
import { res, svc } from "../view/fixtures";
const prod={id:"p",name:"Production",class:"production" as const,deployedRevisionId:"r3"},staging={id:"s",name:"Staging",class:"staging" as const,deployedRevisionId:"r2"};
describe("environment, incident and recovery behavior",()=>{
  it("resolves invalid or overlapping comparisons without permitting same-environment promotion",()=>{
    expect(resolveComparePair([prod,staging],"p",{from:"bogus",to:"p"})).toEqual({from:"s",to:"p",needsUrlUpdate:true});
    expect(compareState(1,prod)).toBe("single-env");expect(compareState(2,{...staging,deployedRevisionId:undefined},prod)).toBe("source-empty");
    expect(compareState(2,{...staging,deployedRevisionId:"r3"},prod)).toBe("same-revision");expect(sourcePreview([],staging)).toBeNull();
  });
  it("pins the whole saved revision, identifies affected resources, and rejects stale or foreign evidence", () => {
    const from = { ...staging, projectId: "project" };
    const to = { ...prod, projectId: "project" };
    const source = { id: "r2", number: 2, projectId: "project", manifest: { ...emptyManifest(), services: [svc("api")] } };
    const target = { id: "r3", number: 3, projectId: "project", manifest: { ...emptyManifest(), resources: [res("db", "postgres")] } };
    const review = wholePromotionReview("project", from, to, source, target)!;
    expect(review.rows.map(r => [r.name, r.op])).toEqual([["api", "create"], ["db", "delete"]]);
    expect(review.warnings.join()).toContain("stateful");
    expect(wholePromotionReview("project", from, to, { ...source, projectId: "other" }, target)).toBeUndefined();
    expect(wholePromotionReview("project", from, to, source, undefined)).toBeUndefined();
    expect(wholePromotionReview("project", from, { ...to, deployedRevisionId: "next" }, source, target)).toBeUndefined();
    expect(wholePromotionReview("project", from, { ...to, activeDeploymentId: "job" }, source, target)?.key).not.toBe(review.key);
  });
  it("prefers real incident data, marks missing feeds as examples",()=>{
    const event={id:"ev",summary:"API error",detail:"verify failed",severity:"high",simulated:false,firedAt:"2026-12-14T02:00:00Z",environmentId:"p"} as AlertEvent;
    const sample={title:"Example issue",status:"ongoing" as const,since:"a",simulated:true,impact:"Example only"};
    expect(incidentView("ev",findAlertEvent([event],"ev"),sample)).toMatchObject({source:"alert",title:"API error",severity:"high",simulated:false});
    expect(incidentView("ev",undefined,sample)).toMatchObject({source:"example",title:"Example issue"});
  });
  it("never offers a database restart or scales above the provider bound",()=>{
    const revisions=[{id:"r3",number:3},{id:"r2",number:2}],environment=prod;
    const db=buildRecoveryOptions({target:{type:"resource",node:{id:"db",kind:"postgres",name:"ledger"} as Resource},environment,revisions});
    expect(db.map(x=>x.kind)).toEqual(["restore_revision"]);
    const svc=buildRecoveryOptions({target:{type:"service",node:{id:"a",kind:"web",name:"API",replicas:10} as Service},environment,revisions});
    expect(svc[0].unavailable).toBeTruthy();expect(defaultRecoveryKind(svc)).toBe("restart");
  });
});
