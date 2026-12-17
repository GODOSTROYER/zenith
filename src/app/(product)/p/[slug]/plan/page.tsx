import type { Metadata } from "next";
import { Suspense } from "react";
import { PlanScreen } from "./plan-screen";

export const metadata: Metadata = { title: "Infrastructure plan" };

/** 35b Infrastructure plan — `/p/[slug]/plan?env=<id>&tab=summary|terraform|drift`. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <PlanScreen />
    </Suspense>
  );
}
