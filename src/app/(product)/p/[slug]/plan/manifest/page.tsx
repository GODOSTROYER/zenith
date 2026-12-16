import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Application manifest" };

/** Scaffold (Wave 0) — replaced by the real screen in S4 plan-release. */
export default function Page() {
  return <ScreenPlaceholder title="Application manifest" screens={["35a"]} slice="S4 plan-release" />;
}
