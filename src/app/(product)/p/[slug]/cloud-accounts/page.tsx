import type { Metadata } from "next";
import { CloudAccountsScreen } from "./_components/cloud-accounts-screen";

export const metadata: Metadata = { title: "Cloud accounts" };

/** 34 Cloud accounts, for the selected environment (`?env=`). */
export default function Page() {
  return <CloudAccountsScreen />;
}
