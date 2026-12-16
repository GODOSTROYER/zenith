import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Review changes" };

/** Scaffold (Wave 0) — replaced by the real screen in S3 setup. */
export default function Page() {
  return <ScreenPlaceholder title="Review changes" screens={["04b"]} slice="S3 setup" />;
}
