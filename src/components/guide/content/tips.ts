/**
 * One-shot tips (55 s1–s3). "Got it" ends one tip, "Skip tips" ends them all.
 * All copy is drawn (reference text 55, verbatim). Each anchor is a hook on a
 * screen another slice owns (see `hooks.ts`); until it is placed the tip stays
 * registered but dormant.
 */
import type { TipDefinition } from "../types";

export const TIPS: TipDefinition[] = [
  {
    id: "new-project-name",
    route: /^\/projects\/new$/,
    anchor: "project-name",
    context: "New project",
    title: "Name your project",
    body: "Choose a name you’ll recognize in Projects. You can use a suggested name to get started.",
    placement: "right",
    drawn: true,
  },
  {
    id: "first-service",
    route: /^\/p\/[^/]+\/setup$/,
    anchor: "first-service-options",
    context: "First service",
    title: "Choose one part of your app",
    body: "Start with a website or a database. You can review the setup and price before you deploy.",
    placement: "right",
    drawn: true,
  },
  {
    id: "review-estimate",
    route: /^\/p\/[^/]+\/setup\/review$/,
    anchor: "review-estimate",
    context: "Review changes",
    title: "Check the monthly estimate",
    body: "Compare the current cost with the new estimate. Only Deploy service starts the rollout.",
    placement: "right",
    drawn: true,
  },
];
