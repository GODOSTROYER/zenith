/**
 * Domain and networking stubs — slice S7 (21 Domains & networking, 22 Connect
 * a domain, 23 Domain status, 41 Custom domains).
 *
 * Custom-domain claims are real on Zenith-managed environments
 * (`/api/platform/v1/environments/:id/domains[/verify|/revoke]`, admin, TXT
 * ownership challenge, environment-scoped, no wildcards) and need only thin
 * client wrappers. Missing: certificate status per host (library-only), the
 * routing record (CNAME/A target), a reachability probe, a primary-address /
 * redirect concept, and a private network address.
 */
import { readStub, writeStub } from "./define";
import { EXAMPLE_NOW, minutesAgo, nameKey } from "./example";

export interface ServingStatus {
  host: string;
  certificate: "ready" | "not_ready" | "missing" | "unknown";
  /** "HTTPS active", "Issuing an HTTPS certificate" */
  detail: string;
}

export interface RoutingRecord {
  hostname: string;
  type: "CNAME" | "A" | "ALIAS";
  /** record name relative to the zone ("app") */
  name: string;
  /** "atlas.zenith.app" */
  target: string;
  /** apex domains cannot take a CNAME: "needs an ALIAS/ANAME at your DNS provider" */
  apex: boolean;
}

export interface DomainProbe {
  domainId: string;
  hostname: string;
  reachable: boolean;
  httpStatus?: number;
  checkedAt: string;
}

export interface PrimaryAddress {
  serviceId: string;
  /** the address links and redirects point to */
  primary: string;
  /** the Zenith address, always kept working */
  zenithHost: string;
  redirects: { from: string; to: string }[];
}

export interface PrivateAddress {
  serviceId: string;
  /** "web.atlas.internal" */
  host: string;
  port: number;
}

const servingStatus = readStub(
  {
    id: "domains.servingStatus",
    kind: "read",
    summary:
      "Certificate status per host served by a Zenith-managed environment (ready / not ready / missing / unknown + sentence), exposing `environmentServingStatus` (managed-serving/readiness.ts) through a route such as GET /api/platform/v1/environments/:id/domains/status.",
    screens: ["21", "23", "41"],
    replaceWith: "environmentServingStatus (src/lib/managed-serving/readiness.ts) — no route",
    label: "Certificate status is an example",
  },
  (_environmentId: string, hints: { hosts: string[] }): ServingStatus[] =>
    hints.hosts.map((host) => ({ host, certificate: "ready", detail: "HTTPS active" }))
);

const routingRecord = readStub(
  {
    id: "domains.routingRecord",
    kind: "read",
    summary:
      "The DNS record that points a custom hostname at the environment's gateway (CNAME to the Zenith address, or A/ALIAS for an apex), returned with the claim alongside the TXT ownership challenge (extend ClaimAnswer with `routingRecord`).",
    screens: ["22", "41"],
    replaceWith: "ClaimAnswer (src/lib/managed-serving/domain-service.ts) — TXT challenge only; env gateway / providers/zenith/tls",
    label: "Example DNS record — confirm the target with your Zenith address",
  },
  (_environmentId: string, hostname: string, hints: { zenithHost?: string } = {}): RoutingRecord => {
    const parts = hostname.split(".");
    const apex = parts.length <= 2;
    return {
      hostname,
      type: apex ? "ALIAS" : "CNAME",
      name: apex ? "@" : parts.slice(0, -2).join("."),
      target: hints.zenithHost ?? "atlas.zenith.app",
      apex,
    };
  }
);

const probe = readStub(
  {
    id: "domains.probe",
    kind: "read",
    summary: "Request a verified custom domain over HTTPS from outside and report whether it answers, with the status code and when it was checked (\"Public access: Connected\").",
    screens: ["23"],
    replaceWith: "none",
    label: "Example check — public access isn't tested yet",
  },
  (_environmentId: string, domainId: string, hints: { hostname?: string; now?: string } = {}): DomainProbe => ({
    domainId,
    hostname: hints.hostname ?? "app.example.com",
    reachable: true,
    httpStatus: 200,
    checkedAt: minutesAgo(hints.now ?? EXAMPLE_NOW, 1),
  })
);

const primaryAddress = readStub(
  {
    id: "domains.primaryAddress",
    kind: "read",
    summary:
      "Which address is primary for a service (custom domain or the Zenith address) and the redirects between them. Needs a primary flag on routes and `Route.redirectTo`; today every host serves the same service and redirects are not supported.",
    screens: ["41", "21"],
    replaceWith: "none — Route (src/lib/domain/types.ts) has host, tls, managedDns only",
    label: "Example setting — the Zenith address is used until primary addresses exist",
  },
  (_environmentId: string, serviceId: string, hints: { zenithHost: string }): PrimaryAddress => ({
    serviceId,
    primary: hints.zenithHost,
    zenithHost: hints.zenithHost,
    redirects: [],
  })
);

const setPrimaryAddress = writeStub<[environmentId: string, serviceId: string, host: string]>({
  id: "domains.setPrimaryAddress",
  kind: "write",
  summary: "Make one host primary for a service and redirect the others to it (manifest route fields), plan-first.",
  screens: ["41"],
  replaceWith: "system.updateRoute — needs primary and redirectTo fields",
  label: "Choosing a primary address isn't available yet",
});

const privateAddress = readStub(
  {
    id: "domains.privateAddress",
    kind: "read",
    summary:
      "The hostname and port other services in the project use to reach a service privately, as the environment's provider names it (Kubernetes service name, ECS service discovery…); null when the provider has none. Old name: networking.privateAddress.",
    screens: ["21"],
    replaceWith: "provider renderers (e.g. src/lib/providers/kubernetes) — not exposed; binding env keys `<NAME>_URL` today",
    label: "Example address — services reach each other through connection variables today",
  },
  (_environmentId: string, serviceId: string, hints: { name: string; projectName: string; port?: number }): PrivateAddress | null => ({
    serviceId,
    host: `${nameKey(hints.name)}.${nameKey(hints.projectName)}.internal`,
    port: hints.port ?? 3000,
  })
);

export const domains = {
  servingStatus,
  routingRecord,
  probe,
  primaryAddress,
  setPrimaryAddress,
  privateAddress,
} as const;
