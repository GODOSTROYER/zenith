/**
 * Every stub, in one list — the frontend/backend ledger (PLAN §5).
 *
 * Grouped by slice in the order of PLAN §6. `npm run redesign:stubs` prints it;
 * `docs/redesign/STUBS.md` is generated from it. Removing a stub because the real
 * thing exists is the definition of backend progress.
 *
 * Screens import a domain module directly (`@/lib/stubs/metrics`); importing
 * this file pulls every example generator, so only tooling, tests and
 * `ExampleDataChip`'s lazy label lookup should.
 */
import type { AnyStub, StubInfo } from "./define";
import { projects } from "./projects";
import { usage } from "./usage";
import { billing } from "./billing";
import { access } from "./access";
import { members } from "./members";
import { approvals } from "./approvals";
import { audit } from "./audit";
import { firstService } from "./first-service";
import { github } from "./github";
import { connections } from "./connections";
import { manifest } from "./manifest";
import { plan } from "./plan";
import { drift } from "./drift";
import { readiness } from "./readiness";
import { release } from "./release";
import { metrics } from "./metrics";
import { logs } from "./logs";
import { health } from "./health";
import { notices } from "./notices";
import { alerts } from "./alerts";
import { services } from "./services";
import { bindings } from "./bindings";
import { sources } from "./sources";
import { catalog } from "./catalog";
import { domains } from "./domains";
import { healthChecks } from "./health-checks";
import { resources } from "./resources";
import { deployments } from "./deployments";
import { revisions } from "./revisions";
import { environments } from "./environments";
import { promotions } from "./promotions";
import { incidents } from "./incidents";
import { recovery } from "./recovery";
import { backups } from "./backups";
import { tour } from "./tour";
import { simulation } from "./simulation";
import { gimbal } from "./gimbal";

/** domain → its stubs, keyed by verb. The key of each entry is the `domain` part of its stubs' ids. */
export const STUB_DOMAINS: Record<string, Record<string, AnyStub>> = {
  projects,
  usage,
  billing,
  access,
  members,
  approvals,
  audit,
  firstService,
  github,
  connections,
  manifest,
  plan,
  drift,
  readiness,
  release,
  metrics,
  logs,
  health,
  notices,
  alerts,
  services,
  bindings,
  sources,
  catalog,
  domains,
  healthChecks,
  resources,
  deployments,
  revisions,
  environments,
  promotions,
  incidents,
  recovery,
  backups,
  tour,
  simulation,
  gimbal,
};

/** The owning slice of each domain (PLAN §6 "Stub domains owned"). */
export const DOMAIN_SLICE: Record<string, string> = {
  projects: "S1", usage: "S1", billing: "S1",
  access: "S2", members: "S2", approvals: "S2", audit: "S2",
  firstService: "S3", github: "S3", connections: "S3",
  manifest: "S4", plan: "S4", drift: "S4", readiness: "S4", release: "S4",
  metrics: "S5", logs: "S5", health: "S5", notices: "S5", alerts: "S5",
  services: "S6", bindings: "S6", sources: "S6 / S8",
  catalog: "S7", domains: "S7", healthChecks: "S7", resources: "S7",
  deployments: "S8", revisions: "S8",
  environments: "S9", promotions: "S9", incidents: "S9", recovery: "S9", backups: "S9",
  tour: "S10", simulation: "S10", gimbal: "S10",
};

export const ALL_STUBS: StubInfo[] = Object.values(STUB_DOMAINS).flatMap((domain) => Object.values(domain).map((stub) => stub.info));

const BY_ID = new Map(ALL_STUBS.map((info) => [info.id, info]));

export function stubById(id: string): StubInfo | undefined {
  return BY_ID.get(id as StubInfo["id"]);
}
