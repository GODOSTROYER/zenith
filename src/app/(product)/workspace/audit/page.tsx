import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Audit log" };

/** Scaffold (Wave 0) — replaced by the real screen in S2 team-access. */
export default function Page() {
  return <ScreenPlaceholder title="Audit log" screens={["44"]} slice="S2 team-access" />;
}
