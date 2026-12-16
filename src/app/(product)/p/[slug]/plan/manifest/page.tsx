import type { Metadata } from "next";
import { Suspense } from "react";
import { ManifestScreen } from "./manifest-screen";

export const metadata: Metadata = { title: "Application manifest" };

/** 35a Application manifest — `/p/[slug]/plan/manifest?env=&node=&view=visual|yaml`. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <ManifestScreen />
    </Suspense>
  );
}
