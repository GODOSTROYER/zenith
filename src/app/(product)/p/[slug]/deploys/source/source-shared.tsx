"use client";
/** Pieces both Source activity states share (45 states 1 and 2). */
import { useState } from "react";
import { StatusBadge } from "@/components/ui/status-badge";
import type { PushStatus } from "@/lib/stubs/sources";
import { PUSH_STATUS } from "@/lib/view/deploys-source";

/** The honest sentence beside every example push (stub label `sources.pushes`). */
export const PUSHES_UNAVAILABLE =
  "Zenith doesn't receive GitHub pushes yet, so there are no real deliveries to show. The pushes below are example data that show how this page will work.";

export function PushStatusPill({ status }: { status: PushStatus }) {
  const s = PUSH_STATUS[status];
  return (
    <StatusBadge variant="pill" tone={s.tone}>
      {s.label}
    </StatusBadge>
  );
}

/** A clock that stays put for the life of the page, so the example data does not refetch each render. */
export function useStableNow(): string {
  const [now] = useState(() => new Date().toISOString());
  return now;
}
