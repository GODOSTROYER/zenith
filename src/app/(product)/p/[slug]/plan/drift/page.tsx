import type { Metadata } from "next";
import { Suspense } from "react";
import { DriftScreen } from "./drift-screen";

export const metadata: Metadata = { title: "Infrastructure drift" };

/** 47 Infrastructure drift (state 1) — `/p/[slug]/plan/drift?env=`. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <DriftScreen />
    </Suspense>
  );
}
