import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import type { Metadata } from "next";
// Shared with the project route; moves to src/components/cloud-accounts/ at integration.
import { CloudAccountsScreen } from "@/app/(product)/p/[slug]/cloud-accounts/_components/cloud-accounts-screen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cloud accounts" };

/** 34 Cloud accounts, workspace list — no "Current" row (no environment here). */
export default function Page() {
  return <CloudAccountsScreen awsOnly={awsPrivateBetaEnabled()} />;
}
