import {renderToStaticMarkup} from "react-dom/server";
import {beforeEach,afterEach,describe,expect,it,vi} from "vitest";
import {AttemptTargetReceipt,SelectedAttemptReceipt} from "@/app/(product)/p/[slug]/deploys/selected-attempt-receipt";
import {deployPhases} from "@/lib/view/deploy-phases";
import {releaseLinks} from "@/components/deploy/run/release-links";
import type {Deployment,DeploymentStep} from "@/lib/domain/types";

const id="attempt-portfolio-before-release-b";
const clock="2026-10-02T10:05:30.000Z", start="2026-10-02T10:00:00.000Z", end="2026-10-02T10:01:12.000Z";
const actor={id:"operator",name:"Synthetic",type:"user" as const};
const unknown={state:"unavailable" as const};
const phase=(seq:number,phase:DeploymentStep["phase"],status:DeploymentStep["status"],error?:string):DeploymentStep=>({id:"s"+seq,seq,phase,status,title:"PRIVATE-COMMAND",targetId:"web",error,startedAt:start,...(status==="done"||status==="failed"?{endedAt:end}:{})});
const run:Deployment={id,projectId:"portfolio",environmentId:"staging",revisionId:"rev-3",status:"failed",steps:[phase(0,"prepare","done"),phase(1,"release","done"),phase(2,"verify","failed","Readiness check returned HTTP 503")],
  changeSummary:"PRIVATE-COMMAND",createdAt:start,startedAt:start,endedAt:end,estCostDeltaUsd:0,actor,outputs:[],executor:"workflow"};
const links=releaseLinks("portfolio","staging",id,3);
function receipt(d=run, journal=links.journal,recovery=links.recovery) {
  const n=document.createElement("div");n.innerHTML=renderToStaticMarkup(<SelectedAttemptReceipt deployment={d} phases={deployPhases(d)} environment="Staging" isProd={false} revision={3} recordedRevision={2} requested={unknown} journal={journal} recovery={recovery}/>);return n;
}
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date(clock));});afterEach(()=>vi.useRealTimers());

describe("selected deployment visual receipt",()=>{
  it("keeps same-revision attempts identifiable without inventing which release is serving",()=>{
    const n=receipt();expect(n.querySelector("h2")?.textContent).toBe("Verification failed");
    const info=n.querySelector("details")!;expect(info.querySelector("summary")?.textContent).toMatch(/Attempt .*….*UTC.*1m 12s/);
    expect(info.querySelector("dd")?.textContent).toBe(id);expect([...info.querySelectorAll("time")].map(t=>t.dateTime)).toEqual([start,start,end]);
    expect(n.textContent).toMatch(/Environment record nowRevision 2Serving revision not verified/);expect(n.textContent).toContain("Readiness check returned HTTP 503");
    expect(n.innerHTML).not.toContain("PRIVATE-COMMAND");expect([...n.querySelectorAll("a")].map(a=>a.getAttribute("href"))).toEqual([links.journal,links.recovery]);
  });
  it("keeps an interrupted running stage grey and an unwritten stage unknown",()=>{
    const n=receipt({...run,steps:[phase(0,"prepare","done"),phase(1,"release","running","Readiness check returned HTTP 503")]});
    expect(n.querySelector("h2")?.textContent).toBe("Deployment stopped");
    expect(n.textContent).toContain("Last recorded stage: Deploy. No completion was recorded for that stage.");
    expect(n.textContent).not.toMatch(/HTTP 503|Deploy failed|Verification failed/);expect([...n.querySelectorAll("ol li")].map(l=>l.textContent)).toEqual(["BuildComplete","DeployNo completion recorded","VerifyNo record"]);
  });
  it("does not expose a mismatching retry link or turn a bad ID into a navigation path",()=>{
    const sibling=releaseLinks("portfolio","staging","attempt-different",3);
    expect(receipt(run,sibling.journal,sibling.recovery).querySelectorAll("a")).toHaveLength(0);
    const secret="sk_live_unusableCredentialOnly";const n=receipt({...run,id:secret},releaseLinks("portfolio","staging",secret,3).journal,links.recovery);
    expect(n.querySelectorAll("a")).toHaveLength(0);expect(n.innerHTML).not.toContain(secret);
  });
  it("keeps links for valid, long opaque attempt keys not suitable as copy",()=>{
    const opaque="record-"+Array.from({length:80},(_,i)=>(i%16).toString(16)).join(""), l=releaseLinks("portfolio","staging",opaque,3);
    const el=receipt({...run,id:opaque},l.journal,l.recovery);expect([...el.querySelectorAll("a")].map(a=>a.getAttribute("href"))).toEqual([l.journal,l.recovery]);expect(el.textContent).not.toContain(opaque);expect(el.querySelector("summary")?.textContent).toContain("…89abcdef");
  });
  it("keeps a missing requested account unknown even when the current target is known",()=>{
    const n=document.createElement("div");n.innerHTML=renderToStaticMarkup(<AttemptTargetReceipt requested={unknown} current={{state:"recorded",label:"Studio Europe",provider:"AWS",region:"eu-west-1"}}/>);
    expect([...n.querySelectorAll("dt")].map(t=>t.textContent)).toEqual(["Requested for this attempt","Configured now"]);expect(n.querySelector("dd")?.textContent).toBe("Target not recorded for this attempt.");expect(n.querySelectorAll("dd")[1].textContent).toContain("Studio Europe");expect(n.querySelector("summary")?.textContent).toContain("Request not recorded");
  });
});
