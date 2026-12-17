import { describe, expect, it } from "vitest";
import Page from "@/app/(product)/p/[slug]/deploys/[deploymentId]/page";
import { DeploymentPage } from "@/app/(product)/p/[slug]/deploys/[deploymentId]/deployment-page";
import { chooseDeploymentView, gateControl } from "@/lib/view/deploys-run";
import { step } from "../view/fixtures";

describe("deployment entry and routes",()=>{
  it("mounts the real dispatcher, not scaffold, keyed to the selected deployment",async()=>{
    const el=await Page({params:Promise.resolve({deploymentId:"d1"})});
    expect(el.type).toBe(DeploymentPage);expect(el.props.deploymentId).toBe("d1");expect(el.key).toBe("d1");
  });
  it("selects build inspection, not generic stop, for a failed prepare step",()=>{
    expect(chooseDeploymentView({status:"failed",steps:[step(1,"prepare","failed")],changeSummary:"test"})).toBe("build-failed");
    expect(chooseDeploymentView({status:"failed",steps:[step(1,"verify","failed")],changeSummary:"test"})).toBe("stopped");
  });
  it("never substitutes a generic details page or compact rollback for approval",()=>{
    expect(chooseDeploymentView({status:"awaiting_approval",steps:[],changeSummary:"Roll back to r2"},{view:"details"})).toBe("approval");
    expect(chooseDeploymentView({status:"succeeded",steps:[],changeSummary:"release"},{view:"details"})).toBe("details");
    expect(gateControl("viewer","editor","Rollback").allowed).toBe(false);
  });
});
