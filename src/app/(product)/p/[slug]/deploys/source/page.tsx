import type { Metadata } from "next";
import { Suspense } from "react";
import { githubStagingFixtureEnabled } from "@/lib/sources/github/staging-fixture-mode";
import { Skeleton } from "@/components/ui/skeleton";
import { SourceView } from "./source-view";

export const metadata: Metadata = { title: "Source activity" };

/** 45 Source activity — the repository, automatic deploys and recent pushes. */
export default function Page() {
  return (
    <Suspense fallback={<div className="p-10"><Skeleton height={28} width="30%" /></div>}>
      <SourceView fixtureEnabled={githubStagingFixtureEnabled()} />
    </Suspense>
  );
}
