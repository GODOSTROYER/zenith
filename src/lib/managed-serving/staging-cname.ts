import { z } from "zod";
import type { EnvironmentClass } from "@/lib/policy/types";
import type { DomainView } from "./domain-service";

const Id = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
const Host = z.string().max(254)
  .transform((value) => value.trim().toLowerCase().replace(/\.$/, ""))
  .refine((value) => {
    const labels = value.split(".");
    return labels.length >= 2 && value.length <= 253 &&
      labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) && !label.startsWith("xn--")) &&
      /[a-z]/.test(labels.at(-1)!);
  });
const Config = z.object({ workspaceId: Id, environmentId: Id, hostname: Host, zone: Host, target: Host }).strict();

export interface StagingCnameRecord {
  environmentId: string;
  domainId: string;
  hostname: string;
  zone: string;
  /** Relative to the explicit zone, never inferred from a public suffix. */
  name: string;
  type: "CNAME";
  target: string;
}

/**
 * Expose only the operator-selected CNAME for one still-verified claim in one
 * staging scope. This describes the record to use, not an observed DNS answer.
 * Configuration is optional and absent by default. This function does no I/O.
 */
export function stagingCnameRecord(
  scope: { workspaceId: string; environmentId: string; environmentClass: EnvironmentClass; provider: string },
  domains: readonly Pick<DomainView, "id" | "environmentId" | "hostname" | "status" | "state" | "lastOutcome">[],
  raw: string | undefined,
): StagingCnameRecord | null {
  if (scope.environmentClass !== "staging" || scope.provider !== "zenith" || !raw || raw.length > 2048) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  const checked = Config.safeParse(parsed);
  if (!checked.success) return null;

  const pilot = checked.data;
  const suffix = "." + pilot.zone;
  if (pilot.workspaceId !== scope.workspaceId || pilot.environmentId !== scope.environmentId ||
    !pilot.hostname.endsWith(suffix) || pilot.hostname === pilot.target) return null;
  const domain = domains.find((candidate) =>
    candidate.environmentId === scope.environmentId && candidate.hostname === pilot.hostname &&
    candidate.status === "verified" && candidate.lastOutcome === "verified" &&
    (candidate.state === "serving" || candidate.state === "renewal_due"));
  if (!domain) return null;

  return {
    environmentId: domain.environmentId,
    domainId: domain.id,
    hostname: domain.hostname,
    zone: pilot.zone,
    name: domain.hostname.slice(0, -suffix.length),
    type: "CNAME",
    target: pilot.target,
  };
}
