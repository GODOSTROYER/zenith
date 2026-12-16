import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Usage & billing" };

/** Scaffold (Wave 0) — replaced by the real screen in S1 workspace-home. */
export default function Page() {
  return <ScreenPlaceholder title="Usage & billing" screens={["42"]} slice="S1 workspace-home" />;
}
