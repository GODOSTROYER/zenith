import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Overview" };

/** Scaffold (Wave 0) — replaced by the real screen in S5 project-views. */
export default function Page() {
  return <ScreenPlaceholder title="Overview" screens={["07"]} slice="S5 project-views" />;
}
