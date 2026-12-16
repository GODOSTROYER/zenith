"use client";
import { RouteError } from "../../_parts/route-error";

export default function ProjectCostsError({ reset }: { reset: () => void }) {
  return <RouteError what="this project’s costs" reset={reset} />;
}
