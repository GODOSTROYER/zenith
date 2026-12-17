import type { Metadata } from "next";
import { ReleasePlanScreen } from "./release-plan-screen";

export const metadata: Metadata = { title: "Release plan" };

/** 49 Deployment readiness — state 2, the service-level release plan. */
export default function Page() {
  return <ReleasePlanScreen />;
}
