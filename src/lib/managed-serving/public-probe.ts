/**
 * One defensive HTTPS observation for a workspace's already proven custom domain.
 * A domain's DNS never chooses the destination: it must resolve exclusively to
 * the operator's dedicated public gateway addresses; the socket receives a
 * validated IPv4 literal. The hostname is used only for SNI, certificate
 * identity and the HTTP Host header. No redirects, arbitrary paths, payloads,
 * credentials, response bodies, or environment-controlled proxy are used.
 */
import { Resolver } from "node:dns/promises";
import { Agent, request } from "node:https";
import { isIPv4 } from "node:net";
import { checkServerIdentity } from "node:tls";
import { classifyAddress } from "@/lib/portability/net";
import { checkCustomHostname } from "./domains";
import { hasFreshPublicProbeProof, type PublicProbeProof } from "./public-proof";

type Claim = PublicProbeProof & { id: string; environmentId: string; hostname: string };
export type DomainProbeResult = {
  domainId: string;
  environmentId: string;
  checkedAt: string;
  state: "not_configured" | "not_verified" | "dns_unavailable" | "dns_mismatch" | "answered" | "unreachable" | "busy";
  httpStatus?: number;
};
export interface PublicProbePorts {
  /** IPv4 only, to avoid an implicit IPv6 or shared-gateway fallback. */
  resolve(hostname: string, signal: AbortSignal): Promise<string[]>;
  head(input: { hostname: string; address: string; signal: AbortSignal }): Promise<number | undefined>;
}
const publicV4 = (ip: string) => isIPv4(ip) && classifyAddress(ip) === "public";
export function parseGatewayAllowlist(raw: string | undefined): readonly string[] {
  if (!raw || raw.length > 128) return [];
  const ips = raw.split(",").map(ip => ip.trim());
  if (ips.length > 8 || !ips.every(publicV4)) return [];
  return [...new Set(ips)];
}

export async function probeClaim(input: {
  claim: Claim; workspaceEnvironmentId: string; baseDomain: string; gatewayAddresses: readonly string[]; now: Date; signal: AbortSignal;
}, ports: PublicProbePorts): Promise<DomainProbeResult> {
  const { claim, workspaceEnvironmentId, now, gatewayAddresses, signal } = input;
  const result = (state: DomainProbeResult["state"], httpStatus?: number): DomainProbeResult => ({
    domainId: claim.id, environmentId: workspaceEnvironmentId, checkedAt: now.toISOString(), state,
    ...(httpStatus === undefined ? {} : { httpStatus }),
  });
  const checked = checkCustomHostname(claim.hostname, input.baseDomain);
  if (claim.environmentId !== workspaceEnvironmentId || !hasFreshPublicProbeProof(claim, now.getTime()) || !checked.ok)
    return result("not_verified");
  if (!gatewayAddresses.length || gatewayAddresses.length > 8 || !gatewayAddresses.every(publicV4)) return result("not_configured");
  let answers: string[];
  try {
    signal.throwIfAborted();
    answers = await ports.resolve(checked.hostname, signal);
    signal.throwIfAborted();
  } catch { return result("dns_unavailable"); }
  if (!answers.length) return result("dns_unavailable");
  if (answers.length > 16 || !answers.every(answer => publicV4(answer) && gatewayAddresses.includes(answer))) return result("dns_mismatch");
  try {
    const code = await ports.head({ hostname: checked.hostname, address: answers[0]!, signal });
    return typeof code === "number" && Number.isInteger(code) && code >= 200 && code <= 599
      ? result("answered", code) : result("unreachable");
  } catch { return result("unreachable"); }
}

/** Process cap is defense in depth. Operators must still enforce gateway and
 * application egress quotas outside the app before enabling the probe. */
export function probeLimiter(clock: () => number = Date.now) {
  const recent = new Map<string, number>();
  let active = 0;
  return async <T>(workspaceId: string, fn: () => Promise<T>): Promise<T | undefined> => {
    const now = clock();
    for (const [ws, until] of recent) if (until <= now) recent.delete(ws);
    if (active >= 4 || recent.size >= 512 || recent.has(workspaceId)) return undefined;
    recent.set(workspaceId, now + 15_000);
    active++;
    try { return await fn(); }
    finally { active--; }
  };
}
export const runLimitedProbe = probeLimiter();

export const publicProbePorts: PublicProbePorts = {
  async resolve(hostname, signal) {
    signal.throwIfAborted();
    const resolver = new Resolver({ timeout: 900, tries: 1 });
    const abort = () => resolver.cancel();
    signal.addEventListener("abort", abort, { once: true });
    try { return await resolver.resolve4(hostname + "."); }
    finally { signal.removeEventListener("abort", abort); }
  },
  head({ hostname, address, signal }) {
    if (!publicV4(address)) return Promise.resolve(undefined);
    return new Promise<number | undefined>((resolve, reject) => {
      const agent = new Agent({ keepAlive: false, maxSockets: 1 });
      const req = request({
        protocol: "https:",
        hostname: address,
        port: 443,
        servername: hostname,
        method: "HEAD",
        path: "/",
        headers: { host: hostname },
        agent,
        minVersion: "TLSv1.2",
        maxHeaderSize: 4096,
        rejectUnauthorized: true,
        checkServerIdentity: (_name, cert) => checkServerIdentity(hostname, cert),
        signal,
      }, response => {
        const status = response.statusCode;
        // A HEAD response's body and headers are never consumed or forwarded.
        response.destroy();
        resolve(status);
      });
      req.once("error", reject);
      req.once("close", () => agent.destroy());
      req.end();
    });
  },
};
