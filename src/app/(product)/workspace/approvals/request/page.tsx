import type { Metadata } from "next";
import { Suspense } from "react";
import { RequestApprovalScreen } from "./request-approval-screen";

export const metadata: Metadata = { title: "Request approval" };

/** 43 Production approvals, state 2 — the requester's view: `?project=<slug>&env=<environment id>`. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <RequestApprovalScreen />
    </Suspense>
  );
}
