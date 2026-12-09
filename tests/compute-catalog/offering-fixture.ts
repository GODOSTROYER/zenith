import type { SourceEvidence } from "@/lib/compute-catalog/types";

/** Synthetic native page evidence for isolated AWS offer fixtures. */
export function awsOffering(region: string, retrievedAt: string): SourceEvidence {
  return { kind: "aws_instance_offerings", url: `https://ec2.${region}.amazonaws.com/?Action=DescribeInstanceTypeOfferings`, retrievedAt, sha256: "a".repeat(64) };
}
