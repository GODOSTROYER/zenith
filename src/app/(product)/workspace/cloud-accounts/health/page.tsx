import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import type { Metadata } from "next";
// Shared with the project route; moves to src/components/cloud-accounts/ at integration.
import { ConnectionHealthScreen } from "@/app/(product)/p/[slug]/cloud-accounts/_components/connection-health-screen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Connection health" };

/** 46 Connection health, state 1, for the workspace. */
export default function Page() {
  return <ConnectionHealthScreen awsOnly={awsPrivateBetaEnabled()} />;
}
