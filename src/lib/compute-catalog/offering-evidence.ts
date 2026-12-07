import type { SourceEvidence } from "./types";

/** The collector archives one regional DescribeInstanceTypeOfferings URL per SDK page. */
function endpoint(source: SourceEvidence) {
  if (source.kind !== "aws_instance_offerings") return;
  let url: URL;
  try { url = new URL(source.url); } catch { return; }
  const host = /^ec2\.([a-z0-9-]+)\.amazonaws\.com(\.cn)?$/.exec(url.hostname);
  if (!host || url.protocol !== "https:" || url.port || url.username || url.password || url.hash ||
      Boolean(host[2]) !== host[1]!.startsWith("cn-") || url.pathname !== "/" ||
      url.searchParams.getAll("Action").join(",") !== "DescribeInstanceTypeOfferings") return;
  return { region: host[1]!, url };
}

/** Legacy catalogs omitted the per-offer page reference. Only a sole, complete, checksummed native page can supply it. */
export function legacyOfferingSources(sources: readonly SourceEvidence[]): Map<string, SourceEvidence> {
  const byRegion = new Map<string, SourceEvidence>();
  const seen = new Set<string>();
  for (const source of sources) {
    if (source.kind !== "aws_instance_offerings") continue;
    const evidence = endpoint(source);
    if (!evidence) return new Map(); // An unattributed offering page could belong to any participating region.
    const { region, url } = evidence;
    if (seen.has(region) || !source.sha256 || !/^[a-f0-9]{64}$/.test(source.sha256) ||
        [...url.searchParams.keys()].some(key => key !== "Action")) byRegion.delete(region);
    else byRegion.set(region, source);
    seen.add(region);
  }
  return byRegion;
}

/** A bound source may also be an operator's archived native export. Recognizable SDK regional URLs must agree. */
export function matchesOfferingRegion(source: SourceEvidence, region: string) {
  if (source.kind !== "aws_instance_offerings") return false;
  try {
    const url = new URL(source.url);
    return /(?:^|\.)amazonaws\.com(?:\.cn)?$/i.test(url.hostname) ? endpoint(source)?.region === region : url.protocol === "https:";
  } catch { return false; }
}
