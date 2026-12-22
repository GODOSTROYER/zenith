import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RecoverySignal, type RecoverySignalProps } from "@/components/deploy/run/recovery-signal";
import { deployPhases } from "@/lib/view/deploy-phases";
import type { DeploymentStep } from "@/lib/domain/types";
const bounds = {at:"2026-12-22T10:00:00.000Z",timeKind:"verification" as const, stage:"verify" as const, httpStatus:503, recordedState:"known" as const};
const step=(id:string,phase:DeploymentStep["phase"],status:DeploymentStep["status"],seq:number):DeploymentStep=>({id,seq,phase,title:"Provider diagnostic should not render",status,targetId:"api",error:"RAW-DO-NOT-RENDER"});
const input={status:"failed" as const,steps:[step("build","prepare","done",1),step("deploy","release","done",2),step("verify","verify","failed",3)]};
const link="/p/demo/deploys/run-3?view=details&section=log#deployment-log";
function view(props:Partial<RecoverySignalProps>={}){
  const el=document.createElement("div");
  el.innerHTML=renderToStaticMarkup(<RecoverySignal phases={deployPhases(input)} status="failed" revision={3} recorded={2} environment="Staging" journal={link} recordedHref="/p/demo/deploys/run-2"
    error="RAW-DO-NOT-RENDER" message="Unfiltered provider text" attemptEvidence={bounds} {...props}/>);
  return el;
}
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date("2026-12-22T10:06:00.000Z"));});
afterEach(()=>vi.useRealTimers());
describe("recorded deployment evidence",()=>{
  it("puts a scoped check status beside a failed attempt, exposes exact UTC without hover, never forwards raw error or URL",()=>{
    const el=view({recordedAddress:{host:"portfolio.fixture.test",state:"reported"}});
    expect(el.querySelector("h2")?.textContent).toBe("Verification failed");
    expect(el.textContent).toMatch(/Recorded check: HTTP 503/);
    expect(el.querySelector("details>summary")?.textContent).toMatch(/Verification 6m ago/);
    expect(el.querySelector("time")?.dateTime).toBe(bounds.at);expect(el.querySelector("time")?.textContent).toContain("UTC");
    expect(el.innerHTML).not.toMatch(/RAW-DO-NOT-RENDER|Unfiltered provider text|Provider diagnostic/);
    expect(el.textContent).toMatch(/Revision 2.*portfolio.fixture.test.*Reported address.*serving for Revision 2/is);
    expect([...el.querySelectorAll("a")].map(l=>l.getAttribute("href"))).toEqual(["/p/demo/deploys/run-2",link]);
  });
  it.each([["none","No release recorded"],["loading","Reading recorded release"],["unavailable","Recorded release unavailable"]] as const)("never borrows a number, host or link from missing historic scope: %s",(recordedState,text)=>{
    const el=view({attemptEvidence:{...bounds,recordedState},recordedAddress:{host:"older.fixture.test",state:"reported"}});
    expect(el.textContent).toContain(text);expect(el.innerHTML).not.toMatch(/older.fixture.test|run-2|Revision 2/);
    expect(el.querySelectorAll("a")).toHaveLength(1);expect(el.querySelector("a")?.getAttribute("href")).toBe(link);
  });
  it("does not turn an interrupted or empty step, future time or unsourced HTTP result into evidence",()=>{
    const phases=deployPhases({status:"failed",steps:[step("build","prepare","running",1)]});
    const el=view({phases,attemptEvidence:{...bounds,at:"2026-12-23T00:00:00.000Z"}});
    expect(el.querySelector("h2")?.textContent).toBe("Deployment failed");
    expect(el.querySelector("time")).toBeNull();expect(el.textContent).not.toContain("HTTP 503");
    expect([...el.querySelectorAll("ol li")].map(e=>e.textContent)).toEqual(["BuildNo completion recorded","DeployNo record","VerifyNo record"]);
  });
  it("does not reuse a non-probe error number as a verified HTTP result",()=>{
    const phases=deployPhases({status:"failed",steps:[step("build","prepare","failed",1)]});
    const el=view({phases,attemptEvidence:{...bounds,stage:"build",timeKind:"attempt"}});
    expect(el.querySelector("h2")?.textContent).toBe("Build failed");expect(el.textContent).not.toContain("HTTP 503");
  });
  it("does not treat an attempted rehearsal as proof that a previous recorded release is simulated",()=>{
    const el=view({rehearsal:true,recordedAddress:{host:"name:pass@host/signed-path",state:"reported"}});
    expect(el.textContent).toContain("Rehearsal · not published");expect(el.textContent).toMatch(/HTTPS serving for Revision 2 is not verified/);
    expect(el.innerHTML).not.toMatch(/signed-path|name:pass/);
  });
});
