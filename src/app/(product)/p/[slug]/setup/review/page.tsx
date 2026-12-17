import type { Metadata } from "next";
import { Suspense } from "react";
import { ReviewFirstService } from "./review-first-service";

export const metadata: Metadata = { title: "Review changes" };

/** 04b Review first service. */
export default function Page() {
  return (
    <Suspense>
      <ReviewFirstService />
    </Suspense>
  );
}
