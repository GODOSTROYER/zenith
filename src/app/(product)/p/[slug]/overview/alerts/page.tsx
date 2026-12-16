import type { Metadata } from "next";
import { AlertsScreen } from "./alerts-screen";

export const metadata: Metadata = { title: "Alerts and health" };

/** 27 Alerts and health — the overview's alerts and service health page. */
export default function Page() {
  return <AlertsScreen />;
}
