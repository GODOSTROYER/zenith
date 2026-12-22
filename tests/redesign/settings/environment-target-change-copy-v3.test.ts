import {describe, expect, it} from "vitest";
import {environmentTargetChangeCopy} from "@/lib/view/environment-target-change-copy";

describe("next deploy target copy never stands in for workload placement", () => {
  it("distinguishes the current saved association, proposed association and stored region", () => {
    const result = environmentTargetChangeCopy({
      envName: "Staging", currentLabel: "First AWS", currentRegion: "ap-south-1",
      nextLabel: "Second AWS", nextRegion: "us-east-1", envRegion: "ap-south-1", hasRecordedRevision: true,
    });
    expect(result.summary).toBe("Use Second AWS for the next deployment to Staging.");
    expect(result.details[0]).toBe("Current saved target: First AWS · ap-south-1.");
    expect(result.details[1]).toBe("Proposed target: Second AWS · us-east-1.");
    expect(result.details).toContain("The environment region stays ap-south-1. Review the proposed target’s us-east-1 region before deploying.");
    expect(result.details.join(" ")).toMatch(/Running resources stay where they are.*does not verify where it is serving/);
    expect(result.receipt).toContain("Nothing was deployed, moved, or deleted.");
    expect(result.receipt).not.toMatch(/serving on|now running|verified|migrated|\$0/);
  });

  it("does not invent a prior target, deployment, or checked region", () => {
    const {details} = environmentTargetChangeCopy({
      envName:"Demo", nextLabel:"Portable", hasRecordedRevision:false,
    });
    expect(details).toHaveLength(3);
    expect(details[0]).toBe("Current saved target: Not confirmed.");
    expect(details.join(" ")).not.toMatch(/region stays|has a recorded|no deployment (?:has|ever)|where it is serving/);
  });

  it("sanitizes locators and cannot disambiguate two identically shown accounts by guess", () => {
    const hidden = environmentTargetChangeCopy({
      envName:"https://example.invalid/private", currentLabel:"s3://private-fixture", currentRegion:"https://private.invalid/cursor",
      nextLabel:"arn:aws:iam::999900001111:role/unit", nextRegion:"012345678999", hasRecordedRevision:false,
    });
    expect(JSON.stringify(hidden)).not.toMatch(/https?:|s3:|arn:|private-fixture|999900001111|012345678999/);
    const same = environmentTargetChangeCopy({
      envName:"Demo", currentLabel:"Team AWS", currentRegion:"us-east-1", nextLabel:"Team AWS", nextRegion:"us-east-1", hasRecordedRevision:false,
    });
    expect(same.details.join(" ")).toMatch(/same displayed name and region.*check the account details/i);
  });
});
