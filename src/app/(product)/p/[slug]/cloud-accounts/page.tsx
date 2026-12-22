import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import {executionIngress} from "@/lib/beta/execution-ingress";
import type { Metadata } from "next";
import { CloudAccountsScreen } from "./_components/cloud-accounts-screen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cloud accounts" };

/** 34 Cloud accounts, for the selected environment (`?env=`). */
export default function Page() {
  return <CloudAccountsScreen awsOnly={awsPrivateBetaEnabled()} executionEnabled={!!executionIngress()} />;
}
