import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AwsOwnershipStatus, type AwsOwnershipStatusProps } from "@/app/(product)/platform/environments/[id]/aws-ownership-status";
const report = {owner:"customer-owned" as const, reason:"identity_only_not_deployable", checkedAt:"2026-12-22T10:00:00.000Z",validUntil:"2026-12-22T10:02:00.000Z"};
function view(props:Partial<AwsOwnershipStatusProps>) {
  const el=document.createElement("div");
  el.innerHTML=renderToStaticMarkup(<AwsOwnershipStatus state="result" savedOwner="customer-owned" report={report} onCheck={()=>{}} {...props}/>);
  return el;
}
describe("read-only AWS ownership presentation",()=>{
  it("separates one saved setting from finite record evidence, never from a choice control",()=>{
    const el=view({});
    expect(el.querySelector('[role="status"]')?.textContent).toMatch(/Saved hosting modeYour AWS account.*Saved ownership matches/);
    expect([...el.querySelectorAll("time")].map(n=>n.dateTime)).toEqual([report.checkedAt,report.validUntil]);
    expect(el.querySelectorAll('[role="radio"],input,select')).toHaveLength(0);
    expect(el.querySelectorAll("button")).toHaveLength(1);
    const missingWindow=view({report:{...report,validUntil:undefined}});
    expect(missingWindow.querySelector('[role="status"]')?.textContent).not.toContain("Saved ownership matches");
  });
  it("removes positive dates and copy on stale/expired/denied, and all past identifiers on denied",()=>{
    for(const state of ["stale","expired","denied"] as const){
      const el=view({state,handoff:{workspaceId:"ws-scoped",projectId:"project-synthetic",environmentId:"environment-staging"}});
      expect(el.textContent).not.toContain("Saved ownership matches");expect(el.querySelector("time")).toBeNull();
      if(state==="denied"){
        expect(el.querySelector("button,details")).toBeNull();
        expect(el.innerHTML).not.toMatch(/ws-scoped|Your AWS account|environment-staging|project-synthetic/);
      }
    }
  });
  it("keeps raw vendor locators, account numbers and unsafe opaque identifiers out of the handoff",()=>{
    const el=view({report:{...report,reason:"current_ownership_evidence_required",validUntil:undefined},handoff:{
      workspaceId:"studio-workspace",projectId:"arn:aws:iam::123456789012:role/should-not-appear",
      environmentId:"123456789012",connectionId:"ghp_dontprintthis",
    }});
    expect(el.innerHTML).toContain("studio-workspace");
    expect(el.innerHTML).not.toMatch(/should-not-appear|123456789012|ghp_dontprintthis/);
    expect(el.querySelector('details dl')?.textContent).toBe("Workspacestudio-workspace");
  });
});
