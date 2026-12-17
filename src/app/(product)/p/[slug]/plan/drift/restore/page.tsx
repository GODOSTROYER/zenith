import type { Metadata } from "next";
import { Suspense } from "react";
import { RestoreScreen } from "./restore-screen";
export const metadata: Metadata = { title: "Review drift resolution" };
export default function Page() { return <Suspense fallback={null}><RestoreScreen /></Suspense>; }
