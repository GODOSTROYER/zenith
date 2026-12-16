import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Release draft" };

/** Scaffold (Wave 0) — replaced by the real screen in S4 plan-release. */
export default function Page() {
  return <ScreenPlaceholder title="Release draft" screens={["48"]} slice="S4 plan-release" />;
}
