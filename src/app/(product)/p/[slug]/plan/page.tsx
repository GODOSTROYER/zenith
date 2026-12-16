import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Infrastructure plan" };

/** Scaffold (Wave 0) — replaced by the real screen in S4 plan-release. */
export default function Page() {
  return <ScreenPlaceholder title="Infrastructure plan" screens={["35b"]} slice="S4 plan-release" />;
}
