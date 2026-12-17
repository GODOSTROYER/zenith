import type { Metadata } from "next";
import { Suspense } from "react";
import { PageLayout } from "@/components/flow/page-layout";
import { Skeleton } from "@/components/ui/skeleton";
import { LogsView } from "./logs-view";

export const metadata: Metadata = { title: "Logs" };

/** 09 Logs — the merged, filterable log of the selected environment. */
export default function Page() {
  return (
    <Suspense
      fallback={
        <PageLayout width="view">
          <Skeleton height={40} width={160} />
          <div className="mt-10 space-y-3">
            <Skeleton height={40} />
            <Skeleton height={320} />
          </div>
        </PageLayout>
      }
    >
      <LogsView />
    </Suspense>
  );
}
