/**
 * One independent HTTPS request to a public hostname, and what it says as evidence.
 *
 * The request goes through the safe prober's rules (`execution/prober.ts`: public addresses only, one resolution,
 * pinned connect, verified certificate, no redirect followed, bounded body) with a transport that also reports the
 * certificate's serial number and the `Location` header. The body is hashed and discarded.
 *
 * On its own the request shows that SOMETHING answered for the hostname. `judgeHttps` accepts it only when it can be
 * tied to the provider chain: the address belongs to the load balancer and the certificate is the listener's.
 */
import { createHash } from "node:crypto";
import dns from "node:dns/promises";
import https from "node:https";
import type { TLSSocket } from "node:tls";
import { ProbeTransportError, createSafeProber, isPublicAddress, type ProbeTransport } from "@/lib/execution/prober";
import type { HostProof, ProofLink } from "./serving";

export type Resolve = (host: string) => Promise<{ address: string; family: 4 | 6 }[]>;

export interface HttpsCheckOptions {
  resolve?: Resolve;
  timeoutMs?: number;
  /** tests only: a private certificate authority, a local port and loopback addresses. Production passes none of them. */
  ca?: string | Buffer | (string | Buffer)[];
  port?: number;
  isAllowedAddress?: (address: string) => boolean;
}

export interface HttpsObservation {
  outcome: "responded" | "refused" | "unreachable";
  reason?: string;
  address?: string;
  status?: number;
  location?: string;
  certificateSerial?: string;
  certificateExpiresAt?: string;
  bodyDigest?: string;
}

/** Hex without separators or leading zeros: ACM writes `0a:bc`, Node writes `0ABC`. */
export const normalizeSerial = (serial: string): string => serial.replace(/[^0-9a-f]/gi, "").toLowerCase().replace(/^0+(?=.)/, "");

const CODE = /^[A-Z][A-Z0-9_]{2,60}$/;

function detailTransport(opts: HttpsCheckOptions, capture: (d: Pick<HttpsObservation, "location" | "certificateSerial">) => void): ProbeTransport {
  return ({ ip, family, host, path, timeoutMs, maxBodyBytes }) =>
    new Promise((resolve, reject) => {
      // The prober validated this address; the socket is opened only to one that passes the same rule here.
      if (!(opts.isAllowedAddress ?? isPublicAddress)(ip)) return reject(new ProbeTransportError("connect", "ADDRESS_REFUSED"));
      const started = performance.now();
      const req = https.request({
        host, port: opts.port ?? 443, method: "GET", path, agent: false, servername: host, rejectUnauthorized: true, minVersion: "TLSv1.2",
        headers: { Host: host, "User-Agent": "zenith-verify/1", Accept: "*/*", "Accept-Encoding": "identity", "Cache-Control": "no-cache", Connection: "close" },
        // the address was resolved and validated once, before this call
        lookup: ((_h: string, o: { all?: boolean }, cb: (...a: unknown[]) => void) => (o?.all ? cb(null, [{ address: ip, family }]) : cb(null, ip, family))) as never,
        ...(opts.ca ? { ca: opts.ca } : {}),
      });
      const deadline = setTimeout(() => req.destroy(new ProbeTransportError("timeout")), timeoutMs);
      const fail = (error: unknown) => {
        clearTimeout(deadline);
        if (error instanceof ProbeTransportError) return reject(error);
        const raw = (error as { code?: unknown })?.code;
        const code = typeof raw === "string" && CODE.test(raw) ? raw : undefined;
        reject(new ProbeTransportError(code && /CERT|TLS|SSL|ALTNAME|SELF_SIGNED|EPROTO|HANDSHAKE|UNABLE_TO/.test(code) ? "tls" : "connect", code));
      };
      req.on("error", fail);
      req.on("response", (res) => {
        const latencyMs = performance.now() - started;
        const cert = (res.socket as TLSSocket).getPeerCertificate();
        const expires = Date.parse(cert?.valid_to ?? "");
        capture({ ...(cert?.serialNumber ? { certificateSerial: normalizeSerial(cert.serialNumber) } : {}), ...(res.headers.location ? { location: res.headers.location.slice(0, 2000) } : {}) });
        const hash = createHash("sha256");
        let bytes = 0;
        let truncated = false;
        const finish = () => {
          clearTimeout(deadline);
          resolve({ status: res.statusCode ?? 0, latencyMs, bytes, truncated, bodyDigest: hash.digest("hex"), ...(Number.isNaN(expires) ? {} : { tlsExpiresAt: new Date(expires).toISOString() }) });
        };
        res.on("data", (chunk: Buffer) => {
          if (truncated) return;
          const part = chunk.subarray(0, maxBodyBytes - bytes);
          hash.update(part);
          bytes += part.length;
          if (part.length < chunk.length) {
            truncated = true;
            finish();
            req.destroy();
          }
        });
        res.on("end", () => void (truncated || finish()));
        res.on("error", fail);
      });
      req.end();
    });
}

export const resolveAll: Resolve = async (host) => (await dns.lookup(host, { all: true, verbatim: true })).map((a) => ({ address: a.address, family: a.family === 6 ? 6 : 4 }));

export async function requestOverHttps(host: string, path: string, opts: HttpsCheckOptions = {}): Promise<HttpsObservation> {
  let seen: Pick<HttpsObservation, "location" | "certificateSerial"> = {};
  const prober = createSafeProber({ resolve: opts.resolve ?? resolveAll, timeoutMs: opts.timeoutMs, transport: detailTransport(opts, (d) => (seen = d)), ...(opts.isAllowedAddress ? { isAllowedAddress: opts.isAllowedAddress } : {}) });
  const r = await prober.probe({ host, path, allowedHosts: new Set([host]) });
  if (r.outcome !== "responded") return { outcome: r.outcome, ...(r.reason ? { reason: r.reason } : {}) };
  return { outcome: "responded", address: r.address, status: r.status, bodyDigest: r.bodyDigest, ...(r.tlsExpiresAt ? { certificateExpiresAt: r.tlsExpiresAt } : {}), ...seen };
}

export interface HttpsExpectation {
  host: string;
  path: string;
  /** addresses the load balancer's own name resolves to */
  loadBalancerAddresses: ReadonlySet<string>;
  /** every address the hostname resolves to, of either family; a client may use any of them */
  hostAddresses: readonly string[];
  /** serial numbers of the certificates attached to the listener */
  certificateSerials: ReadonlySet<string>;
  /** the path is one the application declares healthy, so an error there contradicts it; default true */
  healthPath?: boolean;
  /** Extra evidence only: a different body withdraws the proof, a matching one never grants it. */
  knownResponseDigest?: string;
}

/** Judge one response against the provider chain. Pure. */
export function judgeHttps(seen: HttpsObservation, want: HttpsExpectation): { link: ProofLink; https?: HostProof["https"] } {
  const link = (verdict: ProofLink["verdict"], code: string, detail: string): ProofLink => ({ step: "https", verdict, code, detail });
  if (seen.outcome === "refused") return { link: link("unproven", "request_refused", `The request was not sent: ${seen.reason ?? "refused"}.`) };
  if (seen.outcome === "unreachable") {
    return seen.reason?.startsWith("tls")
      ? { link: link("contradicted", "certificate_invalid", `The hostname did not present a valid certificate: ${seen.reason}.`) }
      : { link: link("unproven", "unreachable", `The hostname did not answer: ${seen.reason ?? "unknown"}.`) };
  }
  const { address = "", status = 0, certificateSerial = "" } = seen;
  const https: NonNullable<HostProof["https"]> = {
    address, status, certificateSerial,
    ...(seen.certificateExpiresAt ? { certificateExpiresAt: seen.certificateExpiresAt } : {}),
    ...(seen.bodyDigest ? { bodyDigest: seen.bodyDigest } : {}),
    knownResponse: want.knownResponseDigest === undefined ? "not_configured" : want.knownResponseDigest === seen.bodyDigest ? "matched" : "different",
  };
  if (!want.loadBalancerAddresses.has(address)) return { https, link: link("unproven", "not_the_load_balancer", "The hostname resolved to an address that is not one of the load balancer's.") };
  if (want.hostAddresses.length === 0 || want.hostAddresses.some((a) => !want.loadBalancerAddresses.has(a))) return { https, link: link("unproven", "another_address", "The hostname also resolves to an address that is not one of the load balancer's.") };
  if (!certificateSerial || !want.certificateSerials.has(certificateSerial)) return { https, link: link("unproven", "not_the_listener_certificate", "The certificate presented is not one attached to the load balancer's listener.") };
  if (status >= 300 && status < 400) {
    let target: URL | undefined;
    try {
      target = seen.location ? new URL(seen.location, `https://${want.host}${want.path}`) : undefined;
    } catch {
      /* an unusable Location is not a redirect to this host */
    }
    if (target?.protocol !== "https:" || target.host !== want.host) return { https, link: link("contradicted", "redirects_elsewhere", "The response redirects away from this hostname or off HTTPS.") };
    https.redirect = "same_host";
  } else if (status >= 400 && status < 500 && want.healthPath === false) {
    return { https, link: link("unproven", "no_declared_response", `The route has no health path below it, and its prefix answered ${status}.`) };
  } else if (status < 200 || status >= 300) return { https, link: link("contradicted", "error_status", `The response status was ${status}.`) };
  if (https.knownResponse === "different") return { https, link: link("unproven", "unexpected_response", "The response is not the configured known response.") };
  return { https, link: link("proven", "answered", `The load balancer answered with status ${status} and the listener's certificate.`) };
}
