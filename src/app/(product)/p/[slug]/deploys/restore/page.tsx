import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Restore a revision" };

/** Scaffold (Wave 0) — replaced by the real screen in S8 deploys. */
export default function Page() {
  return <ScreenPlaceholder title="Restore a revision" screens={["38"]} slice="S8 deploys" />;
}
