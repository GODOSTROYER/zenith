import type { Metadata } from "next";
import { ApprovalScreen } from "./approval-screen";

export const metadata: Metadata = { title: "Request approval" };

/** 49 Deployment readiness — state 3, request approval for an environment that requires it. */
export default function Page() {
  return <ApprovalScreen />;
}
