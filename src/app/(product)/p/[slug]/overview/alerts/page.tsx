import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Alerts and health" };

/** Scaffold (Wave 0) — replaced by the real screen in S5 project-views. */
export default function Page() {
  return <ScreenPlaceholder title="Alerts and health" screens={["27"]} slice="S5 project-views" />;
}
