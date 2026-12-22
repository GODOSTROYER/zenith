import {describe,expect,it} from "vitest";
import {emptyManifest,type Deployment,type Environment,type Revision} from "@/lib/domain/types";
import {isOverviewAttempt,isOverviewEnvironment,latestOverviewAttempt,overviewAttemptSteps,overviewDisplayHost,overviewRevisionSnapshot} from "@/lib/view/overview-record-scope";

const base={id:"failed-run",revisionId:"r",projectId:"p",environmentId:"e",status:"failed",createdAt:"2026-12-18T11:00:00Z",steps:[]} as unknown as Deployment;
const {projectId,environmentId}=base;
describe("project overview incident records do not borrow another scope or synthesize proof",()=>{
  it("keeps the exact stopped attempt even on first deploy; cross-project/env and route-shaped identifiers are never links",()=>{
    const wrong={...base,id:"foreign",projectId:"q",createdAt:"2026-12-18T18:00:00Z"};
    expect(latestOverviewAttempt([wrong,base,{...wrong,environmentId:"other"}],projectId,environmentId)).toBe(base);
    expect(isOverviewAttempt(wrong,"p","e")).toBe(false);
    expect(latestOverviewAttempt([{...base,id:"/foreign"}],"p","e")).toBeUndefined();
    expect(isOverviewEnvironment({id:"e",projectId:"q"} as Environment,"p")).toBe(false);
  });
  it("uses actual instants for recency, not a lexicographic offset or arbitrary tie; sole untimed attempt still retains its log",()=>{
    const offset={...base,id:"offset",createdAt:"2026-12-18T12:00:00+02:00"};
    expect(latestOverviewAttempt([offset,base],"p","e")).toBe(base);
    expect(latestOverviewAttempt([base,{...base,id:"same-time"}],"p","e")).toBeUndefined();
    const untimed={...base,createdAt:"not recorded"};
    expect(latestOverviewAttempt([untimed],"p","e")).toBe(untimed);
    expect(latestOverviewAttempt([untimed,base],"p","e")).toBeUndefined();
  });
  it("a malformed or foreign historical response cannot supply inventory, recorded-revision number, or serving/link authority",()=>{
    const row={id:"r",projectId:"p",number:4,manifest:emptyManifest()} as Revision;
    expect(overviewRevisionSnapshot(row,"p","r")).toBe(row);
    for(const record of [{...row,projectId:"other"},{...row,id:"q"},{...row,number:NaN},{...row,manifest:{...row.manifest,services:[null]}}])
      expect(overviewRevisionSnapshot(record as Revision,"p","r")).toBeUndefined();
    expect(overviewRevisionSnapshot(row,"p",undefined)).toBeUndefined();
  });
  it("suppresses corrupt partial stages while preserving the exact journal identity",()=>{
    const recorded={...base,steps:[{seq:1,phase:"prepare",status:"done"},{seq:2,phase:"unrecognized",status:"failed"}]} as unknown as Deployment;
    const safe=overviewAttemptSteps(recorded);expect(safe.id).toBe(base.id);expect(safe.status).toBe("failed");expect(safe.steps).toEqual([]);
  });
  it("a summary address is text for the host only; sensitive or malformed origin is never reproduced",()=>{
    expect(overviewDisplayHost("app.example:8080/user/path?private=value#test")).toBe("app.example:8080");
    for(const v of ["user:private@app.example/path","https://a.example","a.example\\\\private",":bad",null])
      expect(overviewDisplayHost(v)).toBeUndefined();
  });
});
