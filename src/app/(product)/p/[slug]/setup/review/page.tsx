import type { Metadata } from "next";
import { Suspense } from "react";
import { localReleaseRehearsalEnabled } from "@/lib/beta/local-release-rehearsal";
import {executionIngress} from "@/lib/beta/execution-ingress";
import {awsPrivateBetaEnabled} from "@/lib/beta/profile";
import { ReviewFirstService } from "./review-first-service";

export const metadata: Metadata = { title: "Review changes" };

/** 04b Review first service. */
export default function Page() {
  return (
    <Suspense>
      <ReviewFirstService localRehearsal={localReleaseRehearsalEnabled()} privateAws={awsPrivateBetaEnabled()} executionEnabled={!!executionIngress()} />
    </Suspense>
  );
}
