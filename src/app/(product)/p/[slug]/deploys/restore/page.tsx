import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { RestoreView } from "./restore-view";

export const metadata: Metadata = { title: "Restore a revision" };

/** 38 Restore a revision — `?to=<revisionId>` preselects the release. */
export default function Page() {
  return (
    <Suspense fallback={<div className="p-10"><Skeleton height={28} width="30%" /></div>}>
      <RestoreView />
    </Suspense>
  );
}
