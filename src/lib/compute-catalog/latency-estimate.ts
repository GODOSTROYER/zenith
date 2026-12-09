/**
 * Distance-based latency ESTIMATE for the "no probes registered" fallback.
 *
 * This is not a measurement. Light in fibre covers ~200 km per ms one way, so
 * a round trip costs ~1 ms per 100 km of great-circle distance; real paths are
 * longer (ROUTE_FACTOR) and add access/queuing time (BASE_MS). The p95 factor
 * matches the placement planner's assumption (placement/latency.ts). Results
 * are always reported with `latencyBasis: "estimated_distance"`.
 */
import { GEOS, P95_FACTOR, normalizeUserRegion, regionInfo, type Geo } from "@/lib/placement/latency";
import type { ComputeOffer } from "./types";

const ROUTE_FACTOR = 1.4;
const BASE_MS = 5;

interface Point { lat: number; lon: number }

/** Rough population-weighted centroids of the planner's user regions and geographies. */
const GEO_POINTS: Record<Geo, Point> = {
  india: { lat: 19.1, lon: 72.9 },
  singapore: { lat: 1.35, lon: 103.8 },
  "us-east": { lat: 39.0, lon: -77.5 },
  "us-central": { lat: 41.9, lon: -93.6 },
  "us-west": { lat: 37.4, lon: -121.9 },
  "europe-west": { lat: 50.1, lon: 8.7 },
  japan: { lat: 35.7, lon: 139.7 },
  australia: { lat: -33.9, lon: 151.2 },
  brazil: { lat: -23.5, lon: -46.6 },
};
const USER_REGION_GEO: Record<string, Geo> = {
  india: "india", singapore: "singapore", "us-east": "us-east", "us-west": "us-west",
  europe: "europe-west", japan: "japan", australia: "australia", brazil: "brazil",
};

export function greatCircleKm(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Estimated p95 RTT in ms between two points. */
export function estimateP95RttMs(a: Point, b: Point): number {
  return Math.round((BASE_MS + ROUTE_FACTOR * greatCircleKm(a, b) / 100) * P95_FACTOR);
}

export function audiencePoint(audienceId: string): Point | undefined {
  const user = normalizeUserRegion(audienceId);
  const geo = user ? USER_REGION_GEO[user] : (GEOS as readonly string[]).includes(audienceId) ? audienceId as Geo : undefined;
  return geo ? GEO_POINTS[geo] : undefined;
}

/**
 * Build an estimator from known region coordinates (snapshot geography) with
 * the planner's coarse region→geography table as a fallback.
 */
export function latencyEstimator(regionPoints: ReadonlyMap<string, Point>) {
  return (offer: Pick<ComputeOffer, "provider" | "region">, audienceId: string): number | undefined => {
    const audience = audiencePoint(audienceId);
    if (!audience) return undefined;
    let region = regionPoints.get(`${offer.provider}:${offer.region}`);
    if (!region) {
      const info = regionInfo(offer.provider, offer.region);
      if (info) region = GEO_POINTS[info.geo];
    }
    return region ? estimateP95RttMs(audience, region) : undefined;
  };
}
