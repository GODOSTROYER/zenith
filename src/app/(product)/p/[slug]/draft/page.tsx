import type { Metadata } from "next";
import { DraftScreen } from "./draft-screen";

export const metadata: Metadata = { title: "Release draft" };

/** 48 Release draft — the working copy against the selected environment (`?env=`). */
export default function Page() {
  return <DraftScreen />;
}
