"use client";
import { RouteError } from "../_parts/route-error";

export default function BillingError({ reset }: { reset: () => void }) {
  return <RouteError what="usage and billing" reset={reset} />;
}
