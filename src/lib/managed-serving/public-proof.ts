/** Serving uses a longer proof lease. An active outbound HTTPS observation
 * requires a fresh successful DNS check, without grace or a recent failure. */
export const MAX_PROBE_PROOF_AGE_MS = 15 * 60_000;
export interface PublicProbeProof {
  status: string;
  verifiedAt: string | null;
  expiresAt: string | null;
  lastOutcome: string | null;
}
export function hasFreshPublicProbeProof(claim: PublicProbeProof, now: number): boolean {
  const verifiedAt = Date.parse(claim.verifiedAt ?? "");
  const expiresAt = Date.parse(claim.expiresAt ?? "");
  return claim.status === "verified" && claim.lastOutcome === "verified" && expiresAt > now &&
    verifiedAt <= now && now - verifiedAt <= MAX_PROBE_PROOF_AGE_MS;
}
