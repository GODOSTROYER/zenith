import type { Stratum } from "./layout";

/** Keyboard order across the map: left column to right, top to bottom. */
export const STRATA_ORDER: Stratum[] = ["route", "service", "resource"];

export const STRATUM_LABEL: Record<Stratum, string> = {
  route: "Routes",
  service: "Services",
  resource: "Resources",
};
