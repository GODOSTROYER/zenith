import { describe, expect, it } from "vitest";
import { importChecks, importChecksSummary } from "@/lib/view/import-checks";

type Input = Parameters<typeof importChecks>[0];
type Plan = NonNullable<Input["plan"]>;
const plan: Plan = {multiApp:false,needsAppChoice:false,root:"app",apps:[],services:[
  {root:"app",name:"web",kind:"web",confidence:"high",port:8080,healthPath:undefined},
  {root:"other",name:"SIBLING_SERVICE",kind:"web",confidence:"high",port:undefined,healthPath:undefined},
],datastores:[
  {root:"app",kind:"postgres",supportedInV1:true},{root:"app",kind:"postgres",supportedInV1:true},
  {root:"app",kind:"mongodb",supportedInV1:false},{root:"other",kind:"queue",supportedInV1:true},
],envVars:[],migrations:[],risks:[],unknowns:["legacy-canary"]};
const input = (e:Input["reviewChecks"], p=plan):Input => ({plan:p,reviewChecks:e,truncated:false,unknowns:["private-canary"]});
describe("selected app import checks are actionable rows, not signals",()=>{
  it("projects 3 distinct checks from overlapping signals for one service",()=>{
    const model=importChecks(input({draftChecked:true,reasons:["database-owner","database-owner"]}),"app");
    expect(model.scope).toBe("Service: web");
    expect(model.rows.map(x=>x.title)).toEqual(["Health check","Who owns PostgreSQL?","Connect external MongoDB"]);
    expect(importChecksSummary(model.rows,model.draftState)).toBe("3 checks");
    expect(JSON.stringify(model)).not.toMatch(/SIBLING_SERVICE|queue|private-canary|legacy-canary/);
  });
  it("never treats a configured binding as proof of database ownership",()=>{
    const model=importChecks(input({draftChecked:true,reasons:["database-owner"], service:{hasHealthPath:true,hasPort:true,boundKinds:["postgres","mongodb"]}}),"app");
    expect(model.draftState).toBe("existing");
    // A distinct, source-reported ownership concern remains even after the connection was staged.
    expect(model.rows.map(x=>x.group)).toEqual(["verify"]);
    expect(model.rows.every(x=>x.detail.includes("already") || x.detail.includes("staged"))).toBe(true);
    const resolved=importChecks(input({draftChecked:true,reasons:[], service:{hasHealthPath:true,hasPort:true,boundKinds:["postgres","mongodb"]}}),"app");
    expect(importChecksSummary(resolved.rows,resolved.draftState)).toBe("No open checks");
  });
  it("reports a draft/source port mismatch even when both ports are configured",()=>{
    const model=importChecks(input({draftChecked:true,reasons:[],service:{hasHealthPath:true,hasPort:true,boundKinds:[],portMatchesDetected:false}}),"app");
    expect(model.rows.filter(c=>c.id==="port").map(c=>c.title)).toEqual(["Review the listening port"]);
  });
  it("cannot declare a mismatched folder or an absent transport ready",()=>{
    const wrong=importChecks(input({draftChecked:true,reasons:["database-owner"]}),"different");
    expect(wrong.draftState).toBe("unknown");
    expect(wrong.rows.map(r=>r.id)).toEqual(["scope"]);
    const unknown=importChecks({plan:{...plan,services:[],datastores:[],risks:[],unknowns:[]},truncated:false,unknowns:[]},"app");
    expect(importChecksSummary(unknown.rows,unknown.draftState)).toBe("Draft not checked");
  });
  it("keeps unknown warnings nameless, and doubles neither a category nor a datastore",()=>{
    const model=importChecks(input({draftChecked:true,reasons:["source-unknown","source-unknown","migration","source-warning"]}),"app");
    expect(model.rows.filter(r=>r.id==="unknown")).toHaveLength(1);
    expect(model.rows.filter(r=>r.id==="warning")).toHaveLength(1);
    expect(model.rows.some(r=>r.id==="migration")).toBe(true);
    const legacy=importChecks(input(undefined),"app");
    expect(legacy.rows.every(r=>r.group==="verify")).toBe(true);
    expect(JSON.stringify(legacy)).not.toContain("canary");
  });
});
