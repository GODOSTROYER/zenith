import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import type { Metadata } from "next";
import { ConnectionDetailScreen } from "../../_components/connection-detail-screen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Connection health" };

/** 46 Connection health, state 2 — one connection. */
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
