import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Source activity" };

/** Scaffold (Wave 0) — replaced by the real screen in S8 deploys. */
export default function Page() {
  return <ScreenPlaceholder title="Source activity" screens={["45"]} slice="S8 deploys" />;
}
