import type { Metadata } from "next";
import { ApprovalsScreen } from "./approvals-screen";

export const metadata: Metadata = { title: "Production approvals" };

/** 43 Production approvals, state 1 — pending requests, who can deploy, and a permission preview. */
export default function Page() {
  return <ApprovalsScreen />;
}
