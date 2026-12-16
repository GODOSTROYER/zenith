import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Deploying service" };

/** Scaffold (Wave 0) — replaced by the real screen in S3 setup. */
export default function Page() {
  return <ScreenPlaceholder title="Deploying service" screens={["04c", "04d", "04e"]} slice="S3 setup" />;
}
