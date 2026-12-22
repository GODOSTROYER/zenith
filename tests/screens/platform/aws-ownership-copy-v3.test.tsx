import { describe, expect, it, vi } from "vitest";
import { awsOwnershipCopy as copy, savedAwsHostLabel } from "@/app/(product)/platform/environments/[id]/aws-ownership-copy";
import { EnvironmentState } from "@/app/(product)/platform/environments/[id]/environment-state";
import type { ResourcesView, DriftView } from "@/app/(product)/platform/_lib/read-models";
import { button, click, mount, rerender, text } from "./render";
import { driftReport } from "./fixtures";

const {refresh} = vi.hoisted(() => ({refresh: vi.fn()}));
vi.mock("next/navigation", () => ({useRouter: () => ({refresh})}));
const resources:ResourcesView = {environmentId:"env_prod", rows:[], evidence:"contract"};
const none:DriftView = {report:null, truncated:false,evidence:"contract"};

describe("saved AWS ownership words",()=>{
  it("gives a real owner handoff when evidence is missing; reading records is not the repair",()=>{
    const missing=copy("current_ownership_evidence_required","customer-owned");
    expect(missing.heading).toBe("Ownership review needed");expect(missing.detail).toMatch(/current review.*this environment.*selected AWS connection/i);
    expect(missing.handoff).toMatch(/Zenith operator.*time-limited review.*workspace, project, environment.*AWS connection/i);
    expect(copy("ownership_evidence_unavailable").heading).toContain("unavailable");
    expect(copy("ownership_evidence_unavailable").heading).not.toBe(missing.heading);
  });
  it("does not conflate expired approval, stale browser observation, permission and matched stored evidence",()=>{
    expect(copy("expired").heading).toMatch(/expired/i);expect(copy("expired").handoff).toContain("renew");
    expect(copy("stale").heading).toMatch(/refreshing/);expect(copy("stale").heading).not.toMatch(/expired/);
    expect(copy("denied").detail).toMatch(/workspace administrator/);
    expect(copy("identity_only_not_deployable","customer-owned").detail).toMatch(/permissions, runtime and deployment were not tested/i);
    expect(copy("identity_only_not_deployable",null).heading).toBe("Ownership not confirmed");
  });
  it("does not use display names as evidence of eligibility or emit arbitrary provider text",()=>{
    expect(savedAwsHostLabel("customer-owned")).toBe("Your AWS account");expect(savedAwsHostLabel("zenith-managed")).toBe("Zenith-managed AWS");expect(savedAwsHostLabel()).toBe("Not confirmed");
    expect(copy("managed_target_not_enabled","zenith-managed").handoff).toContain("cannot enable");
    for(const raw of ["https://private.invalid/DO_NOT_SHOW","constructor","toString","__proto__"]){
      const fallback=copy(raw,"zenith-managed");expect(fallback.heading).toBe("Ownership not confirmed");expect(JSON.stringify(fallback)).not.toContain(raw);
    }
  });
});

describe("resource records alongside the ownership review",()=>{
  it("one empty inventory state, no empty detail or redundant empty drift card; refresh reloads the route only",()=>{
    const host=mount(<EnvironmentState resources={resources} drift={none}/>);
    expect(text(host)).toContain("No resource records for this environment");expect(text(host)).toContain("not a count of resources in the cloud");
    expect(text(host)).not.toMatch(/not a live cloud inventory/i);
    expect(text(host)).toContain("No drift report is on file");expect(text(host)).not.toContain("Select a resource");expect(text(host)).not.toContain("No resources in this environment yet");
    expect([...host.querySelectorAll("button")].map(e=>e.textContent)).toEqual(["Reload resource records"]);
    const before=refresh.mock.calls.length;click(button(host,"Reload resource records"));expect(refresh).toHaveBeenCalledTimes(before+1);
    rerender(host,<EnvironmentState resources={resources} drift={none} hasCursor/>);expect(text(host)).toContain("No resource records on this page");expect(text(host)).not.toContain("No resource records for this environment");
  });
  it("does not throw away a recorded drift finding just because there are no resource rows on this page",()=>{
    const report=driftReport({environmentId:resources.environmentId,computedAt:new Date().toISOString(),unobserved:[]});
    const host=mount(<EnvironmentState resources={resources} drift={{...none,report}}/>);
    const finding=report.findings[0]; expect(text(host)).toContain(finding.address);expect(text(host)).not.toContain("No drift report is on file");
    click(button(host,finding.address));expect(text(host)).toContain("The selected resource has no record on this page.");expect(text(host)).not.toContain("Select a resource");
  });
  it("a clipped or wrong-environment report cannot establish a zero or disclose a different environment’s findings",()=>{
    const report=driftReport({environmentId:resources.environmentId,computedAt:new Date().toISOString(),findings:[],unobserved:[]});
    const host=mount(<EnvironmentState resources={resources} drift={{...none,report,truncated:true}}/>);
    expect(text(host)).toContain("Partial drift report");expect(text(host)).not.toContain("No differences in the recorded check");
    const foreign=driftReport({environmentId:"foreign"}); foreign.findings[0]={...foreign.findings[0],address:"NEVER_SHOW_FOREIGN_RESOURCE"};
    rerender(host,<EnvironmentState resources={resources} drift={{...none,report:foreign}}/>);
    expect(text(host)).toContain("Drift comparison unavailable");expect(text(host)).not.toContain("NEVER_SHOW_FOREIGN_RESOURCE");expect(text(host)).not.toContain("No drift report is on file");
  });
});
