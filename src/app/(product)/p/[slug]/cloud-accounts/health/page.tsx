import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import type { Metadata } from "next";
import { ConnectionHealthScreen } from "../_components/connection-health-screen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Connection health" };

/** 46 Connection health, state 1 — every account and its status. */
export default function Page() {
  return <ConnectionHealthScreen awsOnly={awsPrivateBetaEnabled()} />;
}
