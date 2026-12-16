import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Deployment details" };

/** Scaffold (Wave 0) — replaced by the real screen in S8 deploys. */
export default function Page() {
  return <ScreenPlaceholder title="Deployment details" screens={["15", "15b", "15c", "16", "16b", "36", "50"]} slice="S8 deploys" />;
}
