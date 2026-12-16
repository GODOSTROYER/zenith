import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Connect GitHub" };

/** Scaffold (Wave 0) — replaced by the real screen in S3 setup. */
export default function Page() {
  return <ScreenPlaceholder title="Connect GitHub" screens={["33"]} slice="S3 setup" />;
}
