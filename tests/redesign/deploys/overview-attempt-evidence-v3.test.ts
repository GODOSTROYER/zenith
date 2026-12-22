import { describe, expect, it } from "vitest";
import type { Deployment, DeploymentStep } from "@/lib/domain/types";
import { overviewAttemptEvidence as evidence } from "@/lib/view/overview-attempt-evidence";

const now = "2026-12-20T11:00:00Z";
const made = "2026-12-20T08:00:00Z", began = "2026-12-20T08:01:00Z", checked = "2026-12-20T08:04:00Z", ended = "2026-12-20T08:05:00Z";
const step = (over: Partial<DeploymentStep> = {}): DeploymentStep => ({
  id:"verify", seq:3, phase:"verify", targetId:"web", title:"Readiness check", status:"failed",
  startedAt:"2026-12-20T08:03:00Z", endedAt:checked, error:"Readiness check returned HTTP 503.", ...over,
});
const run = (steps: DeploymentStep[] = [step()], over: Partial<Pick<Deployment,"status"|"createdAt"|"startedAt"|"endedAt">> = {}) => ({
  status:"failed" as const, createdAt:made, startedAt:began, endedAt:ended, steps, ...over,
});
describe("Overview historical attempt evidence",()=>{
  it("records a bounded verification result and the failed check’s own exact time, independently of any saved release",()=>{
    for (const recordedState of ["none","loading","unavailable","known"] as const) {
      expect(evidence(run(),recordedState,now)).toEqual({recordedState,timeKind:"verification",timeSource:"step-ended",
        at:"2026-12-20T08:04:00.000Z",stage:"verify",httpStatus:503,checkKind:"readiness"});
    }
  });
  it("uses run end, start or creation in order without relabeling an attempt timestamp as verification",()=>{
    const missingStepEnd=[step({endedAt:undefined})];
    expect(evidence(run(missingStepEnd),"none",now)).toMatchObject({stage:"verify",httpStatus:503,timeKind:"attempt",timeSource:"attempt-ended",at:"2026-12-20T08:05:00.000Z"});
    expect(evidence(run(missingStepEnd,{endedAt:undefined}),"none",now)).toMatchObject({timeKind:"attempt",timeSource:"attempt-started",at:"2026-12-20T08:01:00.000Z"});
    expect(evidence(run(missingStepEnd,{startedAt:undefined,endedAt:undefined}),"none",now)).toMatchObject({timeKind:"attempt",timeSource:"attempt-created",at:"2026-12-20T08:00:00.000Z"});
  });
  it("does not promote an active/pending/skipped step or cancelled/successful/ongoing run into recorded verification",()=>{
    for(const status of ["pending","running","done","skipped"] as const)
      expect(evidence(run([step({status})]),"known",now)).toEqual({recordedState:"known",timeKind:"attempt",timeSource:"attempt-ended",at:"2026-12-20T08:05:00.000Z"});
    for(const status of ["succeeded","cancelled","applying","rolled_back"] as const){
      const actual=evidence(run([step()],{status}),"none",now);expect(actual).not.toHaveProperty("stage");expect(actual).not.toHaveProperty("httpStatus");
    }
  });
  it("uses the earliest uniquely ordered persisted failure, not a later stage, root error, title or raw detail",()=>{
    for(const [phase,stageName] of [["prepare","build"],["release","deploy"],["provision","deploy"]] as const){
      const first=step({id:"first",seq:1,phase,endedAt:undefined});
      const actual=evidence({...run([step(),first]),error:"Readiness check returned HTTP 503."} as ReturnType<typeof run>,"none",now);
      expect(actual.stage).toBe(stageName);expect(actual).not.toHaveProperty("httpStatus");
    }
    for(const steps of [[step(),step({id:"second"})],[step({seq:-1}),step({seq:4})]]){
      const actual=evidence(run(steps),"known",now);expect(actual).not.toHaveProperty("stage");expect(actual).not.toHaveProperty("httpStatus");
    }
  });
  it("can extract only a complete recognized saved probe/reply sentence; raw provider or credential-like text never travels",()=>{
    for(const message of ["Readiness check returned HTTP 503. More: REDACT_ME", "GET https://token.invalid returned HTTP 503.", "AWS credential service returned HTTP 502.",
      "HTTP 503","Readiness check returned HTTP 5037.","Readiness check returned HTTP 200.", "GET /private/REDACT_ME returned HTTP 503."]){
      const actual=evidence(run([step({error:message, title:"REDACT_ME", detail:"REDACT_ME"})]),"none",now);
      expect(actual).not.toHaveProperty("httpStatus");expect(JSON.stringify(actual)).not.toMatch(/REDACT_ME|token\.invalid/);
    }
    const templates = [
      ["GET /healthz responded with HTTP/2 504.","health"], ["GET /ready returned HTTP 504","readiness"],
      ["Verification check returned HTTP 504.","verification"], ["GET /livez returned HTTP 504","liveness"],
      ["HTTPS probe responded with HTTP 504.","http"],
    ] as const;
    for(const [error,checkKind] of templates)expect(evidence(run([step({error})]),"none",now)).toMatchObject({httpStatus:504,checkKind});
    expect(evidence(run([step({error:"HTTP 503"})]),"none",now)).not.toHaveProperty("checkKind");
  });
  it("normalizes explicit offsets while rejecting missing zone, impossible dates, unknown offsets and future or reverse time",()=>{
    expect(evidence(run([step({endedAt:"2026-12-20T13:34:00+05:30"})]),"none",now).at).toBe("2026-12-20T08:04:00.000Z");
    for(const raw of ["2026-12-20", "2026-02-30T11:00:00Z", "2026-12-20T09:00:00", "2026-12-20T09:00:00-00:00", "2027-01-01T00:00:00Z","not a timestamp", "2026-12-20T24:00:00Z"]){
      const actual=evidence(run([step({endedAt:raw})],{createdAt:raw,startedAt:raw,endedAt:raw}),"none",now);
      expect(actual).not.toHaveProperty("at");expect(actual).not.toHaveProperty("timeSource");expect(actual.timeKind).toBe("attempt");
    }
    for(const stepEnd of ["2026-12-20T08:02:00Z", "2026-12-20T08:06:00Z"]){
      expect(evidence(run([step({endedAt:stepEnd})]),"none",now)).toMatchObject({timeSource:"attempt-ended",timeKind:"attempt"});
    }
    const unknown=evidence(run(),"unavailable","bad clock");expect(unknown.at).toBeUndefined();
  });
});
