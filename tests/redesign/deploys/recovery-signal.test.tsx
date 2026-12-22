import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RecoverySignal } from "@/components/deploy/run/recovery-signal";
import { stoppedCopy } from "@/app/(product)/p/[slug]/deploys/[deploymentId]/stopped-view";
import { deploymentBadge } from "@/app/(product)/p/[slug]/deploys/status";
import { deployPhases, deploymentOutcome } from "@/lib/view/deploy-phases";
import { step } from "../view/fixtures";

const run = { status:"failed" as const,revisionId:"r3",previousRevisionId:"r2",error:"Readiness check returned HTTP 503.",steps:[step(1,"prepare","done"),step(2,"release","done"),step(3,"verify","failed",undefined,"Readiness check returned HTTP 503.")] };
const outcome = deploymentOutcome(run,{deployedRevisionId:"r2"});
const props = { phases:deployPhases(run),status:run.status,revision:3,recorded:2,environment:"Staging",journal:"/p/test/deploys/attempt?section=log#deployment-log",recordedHref:"/p/test/deploys/older",error:run.error };
function render(options: Partial<Parameters<typeof RecoverySignal>[0]>={}) {
  const host=document.createElement("div");host.innerHTML=renderToStaticMarkup(<RecoverySignal {...props} {...options}/>);return host;
}
describe("visual recovery evidence",()=>{
  it("shows only the real failed stage, the accurate endpoint scope, and a still accessible precise error",()=>{
    const host=render();expect(host.querySelector("h2")?.textContent).toBe("Verification failed");
    expect(Array.from(host.querySelectorAll("li")).map(item=>item.textContent)).toEqual(["BuildComplete","DeployComplete","VerifyFailed"]);
    expect(host.textContent).toContain("HTTPS unverified");expect(host.querySelector("details")?.open).toBe(false);
    expect(host.querySelector("summary")?.textContent).toContain("HTTP 503");expect(host.querySelector("pre")?.textContent).toBe(run.error);
    expect(host.querySelector('a[aria-label="View recorded Revision 2"]')?.getAttribute("href")).toBe(props.recordedHref);
    expect(host.querySelector(`a[href="${props.journal}"]`)).not.toBeNull();
  });
  it.each([[undefined,"Unknown"],[null,"None recorded"]] as const)("never infers the hidden record (%s)",(recorded,label)=>{
    const host=render({recorded});expect(host.textContent).toContain(label);expect(host.querySelector('a[aria-label^="View recorded"]')).toBeNull();
  });
  it("describes absent phase data as no record rather than a success or a skip",()=>{
    const host=render({phases:deployPhases({status:"failed",steps:[]})});expect(host.textContent?.match(/No record/g)).toHaveLength(3);expect(host.textContent).not.toContain("Complete");
  });
  it.each([["cancelled","Deploy cancelled"],["rolled_back","Rollback recorded"]] as const)("does not make a serving or cleanup claim for %s",(status,heading)=>{
    const host=render({status});expect(host.querySelector("h2")?.textContent).toBe(heading);expect(host.textContent).not.toMatch(/still live|cleanup complete|rollback verified/i);
  });
  it("labels sandbox output as unpublished, not a public URL",()=>{const host=render({rehearsal:true});expect(host.textContent).toContain("Simulated · not published");expect(host.querySelector('a[href^="https://"]')).toBeNull();});
  it("preserves the production warning even when the environment has a custom name",()=>{
    expect(render({production:true,environment:"Blue"}).textContent).toContain("BlueProduction");
    expect(render().textContent).not.toContain("Production");
  });
  it("does not translate a database revision pointer into a claim that it is live",()=>{
    const facts={revisionNumber:3,previousNumber:2,liveNumber:2,envName:"Staging",outcome};
    expect(deploymentBadge({status:"succeeded"},true).label).toBe("Recorded");
    for(const mode of ["stopped","rolled-back"] as const){const copy=stoppedCopy(run,facts,mode);expect(copy.sentence).toContain("records Revision 2");expect(copy.sentence).not.toContain("live");}
  });
});
