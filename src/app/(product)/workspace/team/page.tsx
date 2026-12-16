import type { Metadata } from "next";
import { ScreenPlaceholder } from "@/components/screens/screen-placeholder";

export const metadata: Metadata = { title: "Team & access" };

/** Scaffold (Wave 0) — replaced by the real screen in S2 team-access. */
export default function Page() {
  return <ScreenPlaceholder title="Team & access" screens={["30", "31", "32"]} slice="S2 team-access" />;
}
