import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Cloud accounts" };

/** Scaffold (Wave 0) — replaced by the real screen in S3 setup. */
export default function Page() {
  return <ScreenPlaceholder title="Cloud accounts" screens={["34", "46"]} slice="S3 setup" />;
}
