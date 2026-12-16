import type { Metadata } from "next";
import { ReadinessScreen } from "./readiness-screen";

export const metadata: Metadata = { title: "Deployment readiness" };

/** 49 Deployment readiness — state 1, the release checks. */
export default function Page() {
  return <ReadinessScreen />;
}
