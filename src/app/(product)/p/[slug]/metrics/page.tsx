import type { Metadata } from "next";
import { Suspense } from "react";
import { PageLayout } from "@/components/flow/page-layout";
import { Skeleton } from "@/components/ui/skeleton";
import { MetricsView } from "./metrics-view";

export const metadata: Metadata = { title: "Metrics" };

/** 10 Metrics — S5 project-views. The view reads `?service=&range=&metric=`, hence the Suspense boundary. */
export default function Page() {
  return (
    <Suspense
      fallback={
        <PageLayout width="view">
          <Skeleton height={300} className="block w-full" />
        </PageLayout>
      }
    >
      <MetricsView />
    </Suspense>
  );
}
