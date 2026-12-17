import {beforeEach,describe,it,expect,vi} from "vitest";
import {dependentNames,phaseOf,replicasOf,returnToReview,subjectOf} from "@/lib/view/guide-sim-model";
import {modelDeployment,assessScenario,projectCpu,suggestScale} from "@/lib/view/guide-sim-evidence";
import {Service} from "@/lib/domain/types";
import {api} from "@/lib/client/api";
import {runSimulation, type SimulationInput} from "@/lib/client/guide-sim-run";
vi.mock("@/lib/client/api",()=>({api:vi.fn()}));
const data:SimulationInput={subject:"scale",projectId:"p",envId:"e",serviceName:"api",serviceId:"s",from:2,to:3,factor:1.25,scenario:"pass",neighbors:["db"],attention:0};
const plan={summary:"A plan",costDeltaUsd:8,requiresApproval:true,risk:"low",warnings:[],details:[]};
beforeEach(()=>vi.resetAllMocks());
describe("Simulation only reads plans",()=>{
 it("uses only the plan and exposes unavailable CPU rather than example data",async()=>{
  vi.mocked(api).mockResolvedValue({plan}); const progress=vi.fn(),c=new AbortController();
  const r=await runSimulation(data,c.signal,progress);
  expect(api).toHaveBeenCalledTimes(1);const [url,init]=vi.mocked(api).mock.calls[0];
  expect(url).toBe("/api/actions/ops.scaleService");expect(init?.signal).toBe(c.signal);
  expect(JSON.parse(String(init?.body))).toMatchObject({mode:"plan", scope:{environmentId:"e",projectId:"p"},input:{serviceId:"s",replicas:3}});
  expect(r.plan.costDeltaUsd).toBe(8);expect(r.projection).toMatchObject({source:"unavailable",reason:expect.stringContaining("service-scoped")});
  expect(r.note).toContain("api with db");
  expect(progress.mock.calls).toEqual([[1],[2]]);
 });
 it.each(["first-deploy","draft","release"] as const)("reads provider steps and doesn't deploy for %s",async subject=>{
  vi.mocked(api).mockResolvedValueOnce({plan}).mockResolvedValueOnce({phases:[{name:"Prepare",steps:[{title:"Prepare draft"}]},{name:"Verify",steps:[{title:"Health check"}]}]});
  const r=await runSimulation({...data,subject,scenario:"timeout"},new AbortController().signal,vi.fn());
  const calls=vi.mocked(api).mock.calls;expect(calls.map(([u])=>u)).toEqual(["/api/actions/deploy.plan","/api/environments/e/plan-steps"]);
  expect(JSON.parse(String(calls[0][1]?.body)).mode).toBe("plan");expect(JSON.parse(String(calls[1][1]?.body))).toEqual({revisionSource:"working"});
  expect(r.outcome).toMatchObject({status:"hypothetical",steps:[{phase:"Prepare",count:1,projection:"Planned"},{phase:"Verify",count:1,projection:"Assumed to time out"}]});expect(r.phases).toEqual(["Prepare","Verify"]);expect(r.projection).toBeUndefined();
 });
 it("preserves the backend's blocked reason instead of saying the release succeeded",async()=>{
  vi.mocked(api).mockResolvedValueOnce({plan}).mockResolvedValueOnce({blocked:"Provider not available"});
  const r=await runSimulation({...data,subject:"release"},new AbortController().signal,vi.fn());expect(r.providerBlock).toBe("Provider not available");expect(r.note).not.toContain("Every check passes");
 });
 it("Stop aborts before the next phase and does not execute or read again",async()=>{
  const abort=new AbortController();vi.mocked(api).mockImplementation(async()=>{abort.abort();return {plan};});
  await expect(runSimulation({...data,subject:"release"},abort.signal,vi.fn())).rejects.toThrow();
  expect(api).toHaveBeenCalledTimes(1);
 });
 it("requires a real selected service and propagates plan failures",async()=>{
  await expect(runSimulation({...data,serviceId:undefined},new AbortController().signal,vi.fn())).rejects.toThrow("Select a service");
  expect(api).not.toHaveBeenCalled();vi.mocked(api).mockRejectedValue(new Error("permission denied"));
  await expect(runSimulation(data,new AbortController().signal,vi.fn())).rejects.toThrow("permission denied");
 });
});
describe("URL and topology model",()=>{
 it("preserves review destinations and escaped environment identity",()=>{
  expect(returnToReview("a b","first-deploy","staging dev")).toBe("/p/a%20b/setup/review?env=staging%20dev");
  expect(returnToReview("a","release")).toBe("/p/a/draft/readiness");expect(returnToReview("a","draft")).toBe("/p/a/draft");
 });
 it("bounds invalid replica and state params",()=>{
  expect(replicasOf("-5",3)).toBe(4);expect(replicasOf("2.5",3)).toBe(4);expect(replicasOf("",10)).toBe(10);
  expect(replicasOf("8",1)).toBe(8);expect(subjectOf("whatever")).toBe("scale");expect(phaseOf("run")).toBe("running");expect(phaseOf("unknown")).toBe("setup");
 });
 it("resolves both ends of bindings without inventing unrelated dependencies",()=>{
  expect(dependentNames("a",[{from:"d",to:"a"},{from:"a",to:"d"},{from:"a",to:"c"}],[{id:"a",name:"api"},{id:"b",name:"skip"},{id:"c",name:"worker"},{id:"d",name:"database"}])).toEqual(["worker","database"]);
 });
});

describe("Projection evidence boundaries",()=>{
 const scope={environmentId:"e",serviceId:"s",deployedRevisionId:"rev"};
 const when=1000000;
 const cpu={...scope,observedReplicas:2,observedAt:when,meanPercent:60,source:"service metrics",simulated:false,stale:false};
 it("forms a scoped model only from matching current measured facts",()=>{
   expect(projectCpu(scope,3,1.25,cpu,when)).toMatchObject({source:"measured-baseline",current:60,projected:50,atCapacity:false});
   for (const wrong of [{...cpu,simulated:true},{...cpu,stale:true},{...cpu,environmentId:"other"},{...cpu,serviceId:"other"},{...cpu,deployedRevisionId:"old"},{...cpu,observedAt:1}])
     expect(projectCpu(scope,3,1.25,wrong,when).source).toBe("unavailable");
   expect(projectCpu(scope,1,2,cpu,when)).toMatchObject({source:"measured-baseline",projected:100,atCapacity:true});
 });
 it("does not infer capacity or eligibility from an alert's prose or a static job",()=>{
   const web=Service.parse({id:"a",name:"web",kind:"web",source:{type:"image",image:"x"},replicas:2});
   expect(suggestScale([web],undefined)).toEqual({serviceId:"a",replicas:3,serviceName:"web",basis:"draft"});
   expect(suggestScale([web,{...web,id:"b"}],undefined)).toBeUndefined();
   expect(suggestScale([{...web,replicas:10}],"a")).toBeUndefined();
   expect(suggestScale([{...web,ownership:"external"}],"a")).toBeUndefined();
   expect(suggestScale([{...web,kind:"cron"}],"a")).toBeUndefined();
 });
 it("cannot model a check unsupported by the provider or report a block as release success",()=>{
   expect(modelDeployment([{name:"Prepare",steps:[{title:"Prepare"}]}],"timeout").status).toBe("unavailable");
   expect(modelDeployment([],"pass","Plan blocked")).toEqual({status:"unavailable",reason:"Plan blocked"});
   expect(assessScenario({subject:"release",serviceName:"api",approval:true,attention:0,scenario:"pass",dependencies:[]})).toContain("requires approval");
 });
});
