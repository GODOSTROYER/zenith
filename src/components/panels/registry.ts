/**
 * Panel name → lazily loaded component (PLAN §3 "Canvas panels", §4.4).
 *
 * FROZEN after Wave 0. A slice replaces its own folder's `index.tsx` (a default
 * export taking `PanelProps`); it never edits this file. Need another flag or
 * panel? File a shared request with the orchestrator.
 */
import type { ComponentType } from "react";
import type { PanelName } from "@/components/canvas/use-panel-route";

export type { PanelName } from "@/components/canvas/use-panel-route";

export interface PanelProps {
  /** every query key except `env` and `panel` */
  params: Readonly<Record<string, string>>;
  /** clears the panel from the URL; focus returns to the canvas node */
  close(): void;
}

export interface PanelEntry {
  load: () => Promise<{ default: ComponentType<PanelProps> }>;
  /** "side": 468px card on the right (≥1024px). "wide": covers most of the canvas (12, 14). Phones: full sheet either way. */
  presentation: "side" | "wide";
  /** accessible name while the panel loads or fails */
  title: string;
}

export const PANELS: Record<PanelName, PanelEntry> = {
  service: { load: () => import("./service"), presentation: "side", title: "Service" },
  connection: { load: () => import("./connection"), presentation: "side", title: "Connection" },
  "add-service": { load: () => import("./add-service"), presentation: "wide", title: "Add service" },
  "service-setup": { load: () => import("./service-setup"), presentation: "side", title: "Set up service" },
  review: { load: () => import("./review"), presentation: "wide", title: "Review changes" },
  domains: { load: () => import("./domains"), presentation: "side", title: "Domains" },
  "health-checks": { load: () => import("./health-checks"), presentation: "side", title: "Health checks" },
  "environment-create": { load: () => import("./environment-create"), presentation: "side", title: "New environment" },
  "environment-compare": { load: () => import("./environment-compare"), presentation: "side", title: "Compare environments" },
  incident: { load: () => import("./incident"), presentation: "side", title: "Incident" },
  recovery: { load: () => import("./recovery"), presentation: "side", title: "Recovery" },
  backups: { load: () => import("./backups"), presentation: "side", title: "Backups" },
  simulate: { load: () => import("./simulate"), presentation: "side", title: "Simulate a change" },
  gimbal: { load: () => import("./gimbal"), presentation: "side", title: "Gimbal" },
};
