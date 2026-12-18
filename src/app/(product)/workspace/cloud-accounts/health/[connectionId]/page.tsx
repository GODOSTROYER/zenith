import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import type { Metadata } from "next";
// Shared with the project route; moves to src/components/cloud-accounts/ at integration.
import { ConnectionDetailScreen } from "@/app/(product)/p/[slug]/cloud-accounts/_components/connection-detail-screen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Connection health" };

/** 46 Connection health, state 2, for the workspace. */
export default async function Page({ params }: { params: Promise<{ connectionId: string }> }) {
  const { connectionId } = await params;
  return <ConnectionDetailScreen awsOnly={awsPrivateBetaEnabled()} connectionId={safeDecode(connectionId)} />;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
