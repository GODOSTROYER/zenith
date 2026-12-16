import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Project costs" };

/** Scaffold (Wave 0) — replaced by the real screen in S1 workspace-home. */
export default function Page() {
  return <ScreenPlaceholder title="Project costs" screens={["42"]} slice="S1 workspace-home" />;
}
