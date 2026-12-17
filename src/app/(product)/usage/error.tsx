"use client";
import { RouteError } from "./_parts/route-error";

export default function UsageError({ reset }: { reset: () => void }) {
  return <RouteError what="usage" reset={reset} />;
}
