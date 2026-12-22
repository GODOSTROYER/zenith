import { describe,expect,it } from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {deploymentAttemptDetail as detail} from "@/lib/view/deployment-attempt-detail";
import {ImpactStats,type ImpactStatsProps} from "@/app/(product)/p/[slug]/deploys/impact-stats";
import type {Deployment,DeploymentStep} from "@/lib/domain/types";

const now="2026-05-04T12:30:00.000Z", created="2026-05-04T12:00:00.000Z", start="2026-05-04T12:05:00.000Z", end="2026-05-04T12:06:30.000Z";
const step=(seq:number,phase:DeploymentStep["phase"],status:DeploymentStep["status"]):DeploymentStep=>({id:"s"+seq,seq,phase,status,title:"DO_NOT_DISPLAY_STEP_TITLE",targetId:"",detail:"DO_NOT_DISPLAY_DETAILS",error:"DO_NOT_DISPLAY_ERROR"});
const run=(over:Partial<Pick<Deployment,"id"|"createdAt"|"startedAt"|"endedAt"|"status"|"steps">>={})=>({id:"attempt-A",createdAt:created,startedAt:start,endedAt:end,status:"failed" as const,steps:[] as DeploymentStep[],...over});
const props:ImpactStatsProps={deployment:{id:"attempt-A",revisionId:"r3",previousRevisionId:"r2",estCostDeltaUsd:12}, live:true, currentMonthlyUsd:87,
  pricingLabel:"CURRENT_PRICING_SENTINEL",hosting:"CURRENT_HOST_SENTINEL",simulated:true,head:{state:"ready",headline:undefined}};
const html=(p:Partial<ImpactStatsProps>={})=>{const el=document.createElement("div");el.innerHTML=renderToStaticMarkup(<ImpactStats {...props} historicalOnly {...p}/>);return el;};

describe("exact-attempt historical identity, stage and elapsed time",()=>{
  it("separates retries of the same revision, safely recognizes actual run IDs and sanitizes suspicious IDs",()=>{
    expect(detail(run({id:"attempt-A"}),now).attemptId).toBe("attempt-A");
    expect(detail(run({id:"attempt-B"}),now).attemptId).toBe("attempt-B");
    const uuid="550e8400-e29b-41d4-a716-446655440000";
    expect(detail(run({id:uuid}),now).attemptId).toBe(uuid);
    for(const id of ["https://private.invalid/access","arn:aws:iam::012345678901:role/user","ghp_"+'X'.repeat(38),"run_sb_secret_"+'X'.repeat(30)])
      expect(detail(run({id}),now).attemptId).toBeUndefined();
  });
  it("preserves recognized requested work without echoing free-form notes, diagnostics, credential-like details or other attempts",()=>{
    for(const [raw,expected] of [["Update portfolio landing page","Update the portfolio landing page"],["Update the portfolio service","Update the portfolio service"],["Retry r3","Retry r3"],["Roll back to r2","Roll back to r2"],["1 added, 2 removed","1 added, 2 removed"],["no changes","No changes requested"]]){
      expect(detail({...run(),changeSummary:raw},now).change).toBe(expected);
    }
    for(const raw of ["Update the portfolio service, token ABC","Run curl https://private.example/","2 removed, 1 added","Retry r0003","Retry r2\nPRIVATE", "1 added, 2 added", "PRIVATE-COMMAND",""]){
      const projected=detail({...run(),changeSummary:raw},now);expect(projected.change).toBeUndefined();expect(JSON.stringify(projected)).not.toMatch(/private|curl|token/i);
    }
    expect(detail({...run({id:"not/a/scoped/attempt"}),changeSummary:"Update the portfolio service"},now).change).toBeUndefined();
  });
  it("publishes only plausible run-start/terminal duration and never substitutes request/verification time for start",()=>{
    expect(detail(run(),now)).toMatchObject({startedAt:start,durationMs:90000});
    expect(detail(run({startedAt:"2026-05-04T17:35:00+05:30"}),now).startedAt).toBe(start);
    for(const stamp of [undefined,"2026-02-30T12:00:00Z","2026-05-04T12:05:00","2026-05-05T17:35:00Z","2026-05-04T11:59:00Z"]){
      const result=detail(run({startedAt:stamp}),now);expect(result.startedAt).toBeUndefined();expect(result.durationMs).toBeUndefined();
    }
    expect(detail(run({endedAt:"2026-05-04T12:02:00Z"}),now).durationMs).toBeUndefined();
    expect(detail(run({status:"applying",endedAt:end}),now).durationMs).toBeUndefined();
    expect(detail(run({endedAt:undefined}),now)).toMatchObject({startedAt:start});expect(detail(run({endedAt:undefined}),now).durationMs).toBeUndefined();
    expect(detail(run({endedAt:start}),now).durationMs).toBe(0);
  });
  it("defines last stage from uniquely recorded step progress, not overall terminal status, pending/skipped or the error/title",()=>{
    const r=detail(run({steps:[step(3,"verify","pending"),step(1,"prepare","done"),step(2,"release","running")]}),now);
    expect(r).toMatchObject({lastStage:"deploy",interrupted:true});expect(JSON.stringify(r)).not.toMatch(/DO_NOT_DISPLAY/);
    const stopped=detail(run({steps:[step(1,"prepare","done"),step(2,"release","pending"),step(3,"verify","skipped")]}),now);
    expect(stopped).toMatchObject({lastStage:"build",interrupted:false});
    for(const steps of [[step(2,"verify","skipped")],[step(1,"prepare","done"),step(1,"release","running")],[{...step(1,"verify","done"),seq:-1}]]){
      const result=detail(run({steps}),now);expect(result.lastStage).toBeUndefined();expect(result.interrupted).toBe(false);
    }
    expect(detail(run({steps:[{...step(2,"verify","running"),endedAt:end}]}),now).interrupted).toBe(false);
    expect(detail(run({steps:[{...step(2,"verify","running"),startedAt:"2026-05-05T00:00:00Z"}]}),now).interrupted).toBe(false);
    expect(detail(run({status:"verifying",steps:[step(3,"verify","running")]}),now).interrupted).toBe(false);
  });
});

describe("stopped deployment impact is not a present-day cost/hosting receipt",()=>{
  it("uses the selected attempt's estimate only, even if the original call still supplies today's price/mode",()=>{
    const el=html();expect(el.querySelector("dl")?.getAttribute("aria-label")).toBe("Recorded revision changes and estimated cost");
    expect(el.textContent).toContain("Estimated monthly change");expect(el.textContent).toContain("+$12/mo");
    expect(el.textContent).toContain("Not recorded in this attempt");expect(el.innerHTML).not.toMatch(/\$87|CURRENT_PRICING_SENTINEL|CURRENT_HOST_SENTINEL|Simulated|Nothing billed|No changes/);
    expect(html({historicalOnly:false}).textContent).toContain("CURRENT_HOST_SENTINEL");
  });
  it("separates missing from recorded zero/increase/decrease without inventing a bill",()=>{
    for(const [delta,expected] of [[Number.NaN,"Not recorded"],[0,"No estimated change"],[-8,"−$8.00/mo"],[0.001,"Increase under $0.01/mo"]] as const){
      expect(html({deployment:{...props.deployment,estCostDeltaUsd:delta}}).textContent).toContain(expected);
    }
  });
  it("uses bounded numeric/size evidence, omitting raw service names, missing comparisons and diagnostics",()=>{
    const head={state:"ready" as const,headline:{label:"DO_NOT_DISPLAY_SERVICE instances",serviceName:"DO_NOT_DISPLAY_SERVICE",before:"1",after:"3"}};
    const ok=html({head});expect(ok.textContent).toContain("Desired instances1 → 3");expect(ok.innerHTML).not.toContain("DO_NOT_DISPLAY_SERVICE");
    const bad=html({head:{...head,headline:{...head.headline,before:"https://private.invalid/detail"}}});expect(bad.textContent).toContain("Not recorded in this attempt");expect(bad.innerHTML).not.toContain("private.invalid");
    expect(html({head:{state:"error"}}).textContent).toContain("Revision comparison unavailable");
  });
});
