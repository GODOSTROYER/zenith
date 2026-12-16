import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Usage" };

/** Scaffold (Wave 0) — replaced by the real screen in S1 workspace-home. */
export default function Page() {
  return <ScreenPlaceholder title="Usage" screens={["06"]} slice="S1 workspace-home" />;
}
