import type { Metadata } from "next";
import { OverviewScreen } from "./overview-screen";

export const metadata: Metadata = { title: "Overview" };

/** 07 Overview — health, instances, monthly cost and the latest release of the selected environment. */
export default function Page() {
  return <OverviewScreen />;
}
