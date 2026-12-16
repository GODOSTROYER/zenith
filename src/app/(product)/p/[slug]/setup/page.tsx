import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Add your first service" };

/** Scaffold (Wave 0) — replaced by the real screen in S3 setup. */
export default function Page() {
  return <ScreenPlaceholder title="Add your first service" screens={["04"]} slice="S3 setup" />;
}
