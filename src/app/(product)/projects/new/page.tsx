import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "New project" };

/** Scaffold (Wave 0) — replaced by the real screen in S1 workspace-home. */
export default function Page() {
  return <ScreenPlaceholder title="New project" screens={["03", "55"]} slice="S1 workspace-home" />;
}
