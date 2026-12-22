/**
 * Cloud accounts (34) and Connection health (46) — what the screens draw, from
 * real data only: bootstrap `providers` (availability is the registry's own
 * answer), bootstrap `connections` (product records with `status` and
 * `lastCheckedAt`), the selected environment's `connectionId`, and — when the
 * platform list answers — `ConnectionView` for the account id and the last
 * verification sentence.
 *
 * Honesty rules (PLAN D2, setup map open questions 1, 2, 4):
 * - Planned providers keep their row but never offer "Connect"; Preview is
 *   always labelled; the Sandbox is "Simulated".
 * - Keyless connections hold no session, so nothing ever says "expired": a
 *   failed check reads "Verification failed" / "Needs attention".
 * - A region is shown with the provider's own label, or as stored; never an
 *   invented AWS region.
 *
 * Pure: no React, no fetch. `lib` never imports `components`.
 */
import { isAwsBetaTarget } from "@/lib/beta/profile";
import { roleReaches, type WorkspaceRole } from "@/lib/domain/roles";
import type { CloudConnection } from "@/lib/domain/types";
import { providerMarkFor, type ProviderMarkKind } from "./mark-kinds";

export type Availability = "available" | "preview" | "planned";

/** One entry of bootstrap `providers[]`. */
export interface ProviderLike {
  id: string;
  displayName: string;
  availability: Availability;
  tagline?: string;
  regions: { id: string; label: string }[];
}

/** The fields of a platform `ConnectionView` these screens read (GET /api/platform/v1/connections). */
export interface PlatformViewLike {
  id: string;
  provider: string;
  status: "pending_verification" | "verified" | "failed" | "revoked" | string;
  label?: string;
  region?: string;
  revokedAt?: string;
  verifiedAt?: string;
  verificationDetail?: string;
  identity?: Record<string, string>;
}

type ConnectionLike = Omit<Pick<
  CloudConnection,
  "id" | "provider" | "label" | "region" | "status" | "lastCheckedAt" | "grantedPermissions" | "declaredPermissions"
>, "provider"> & { provider: string } &
  Partial<Pick<CloudConnection, "platformConnectionId" | "revokedAt" | "createdAt">>;

/** The providers the design draws, in its order. Others appear only when the workspace has a connection to them. */
export const DESIGN_PROVIDERS = ["zenith", "aws", "gcp", "azure"] as const;

/** AWS is the only customer-cloud selection offered in the redesigned setup.
 * Zenith-managed is a distinct, configuration-gated platform, and the two
 * local modes do not deploy to a customer cloud. */
export function isUpcomingCloudOption(id: string, awsOnly = false): boolean {
  if (awsOnly) return !isAwsBetaTarget(id);
  return !["aws", "zenith", "sandbox", "localstack"].includes(id);
}


/** Where an AWS account is connected today (the guided keyless flow). */
export const AWS_CONNECT_HREF = "/platform/connections/aws";

/** Changing where an environment deploys (`env.setConnection`) and creating connections are admin actions. */
export const HOSTING_ROLE: WorkspaceRole = "admin";
/** `connection.check` / `connection.verify` need an editor. */
export const CHECK_ROLE: WorkspaceRole = "editor";

/* ------------------------------- small words ------------------------------- */

/** The design's row titles: "Zenith-managed", "Amazon Web Services", "Google Cloud", "Microsoft Azure". */
export function providerTitle(id: string, provider?: ProviderLike): string {
  if (id === "zenith") return "Zenith-managed";
  if (id === "sandbox") return "Zenith Sandbox";
  return provider?.displayName ?? DEFAULT_NAMES[id] ?? id;
}

const DEFAULT_NAMES: Record<string, string> = {
  aws: "Amazon Web Services",
  gcp: "Google Cloud",
  azure: "Microsoft Azure",
  zenith: "Zenith managed platform",
  sandbox: "Zenith Sandbox",
  localstack: "LocalStack",
  kubernetes: "Kubernetes",
  oci: "Oracle Cloud",
};

/** The short provider word before the account id: "AWS · •••• 4821". */
export function providerShortName(id: string): string {
  const short: Record<string, string> = {
    aws: "AWS",
    gcp: "GCP",
    azure: "Azure",
    zenith: "Zenith",
    sandbox: "Sandbox",
    localstack: "LocalStack",
    kubernetes: "Kubernetes",
    oci: "OCI",
  };
  return short[id] ?? id.toUpperCase();
}

/** The row subtitle when a provider has no connection yet. Planned providers never say "Connect". */
function unconnectedDescription(id: string, availability: Availability | undefined): string {
  if (availability === "planned") return "Planned — not available for deploys.";
  switch (id) {
    case "zenith":
      return "Zenith handles hosting and billing.";
    case "aws":
      return "Connect an AWS account";
    case "gcp":
      return "Connect a Google Cloud project";
    case "azure":
      return "Connect an Azure subscription";
    case "sandbox":
      return "Simulated cloud — nothing is provisioned.";
    default:
      return "Not connected";
  }
}

export type LabelTone = "neutral" | "warn" | "info";
export interface AvailabilityLabel {
  label: "Preview" | "Planned" | "Simulated";
  tone: LabelTone;
  /** the honest sentence, for a tooltip or a screen reader */
  description: string;
}

/**
 * The availability chip a provider row carries (D2). Available providers carry
 * none — the absence is the "Available" state, as drawn — except the Sandbox,
 * which is always "Simulated".
 */
export function availabilityLabel(provider: Pick<ProviderLike, "id" | "availability" | "displayName"> | undefined, id?: string): AvailabilityLabel | null {
  const pid = provider?.id ?? id;
  if (pid === "sandbox")
    return { label: "Simulated", tone: "neutral", description: "Simulated cloud: deploys run end to end, nothing is provisioned or billed." };
  if (!provider) return null;
  if (provider.availability === "planned")
    return { label: "Planned", tone: "neutral", description: `${provider.displayName} is planned — not available for deploys.` };
  if (provider.availability === "preview")
    return { label: "Preview", tone: "warn", description: `${provider.displayName} is in preview: Zenith plans and exports for it, but does not apply changes yet.` };
  return null;
}

/** "us-east-1" → the provider's own label for it ("US East (N. Virginia)"); unknown ids are shown as stored. */
export function regionLabel(provider: ProviderLike | undefined, region: string | undefined): string | undefined {
  if (!region) return undefined;
  return provider?.regions.find((r) => r.id === region)?.label ?? region;
}

/** "123456784821" → "•••• 4821". Short or empty ids are never padded into something that looks real. */
export function maskAccountId(accountId: string | undefined | null): string | undefined {
  const id = (accountId ?? "").replace(/\s+/g, "");
  if (id.length < 4) return undefined;
  return `•••• ${id.slice(-4)}`;
}

/** "2026-12-16T09:54:12Z" → "09:54 UTC". */
export function formatUtcTime(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
}

/** The newest `lastCheckedAt` across connections, or undefined when none was ever checked. */
export function lastCheckedAt(connections: readonly Pick<ConnectionLike, "lastCheckedAt">[]): string | undefined {
  let newest: string | undefined;
  for (const c of connections) {
    if (c.lastCheckedAt && (!newest || c.lastCheckedAt > newest)) newest = c.lastCheckedAt;
  }
  return newest;
}

/** Why `role` may not change hosting, or undefined when it may. `null` (demo / signed out) is left to the server. */
export function hostingGate(role: WorkspaceRole | null | undefined): string | undefined {
  if (role === undefined) return "Still loading your role in this workspace.";
  if (roleReaches(role, HOSTING_ROLE)) return undefined;
  return "Only a workspace admin can change where this project is hosted.";
}

/** Why `role` may not re-check connections, or undefined when it may. */
export function checkGate(role: WorkspaceRole | null | undefined): string | undefined {
  if (role === undefined) return "Still loading your role in this workspace.";
  if (roleReaches(role, CHECK_ROLE)) return undefined;
  return "Checking access needs the Developer role or higher.";
}

/** The connection a provider row stands for: healthy first, then any that is not revoked. */
function connectionFor<C extends ConnectionLike>(connections: readonly C[], providerId: string): C | undefined {
  const live = connections.filter((c) => c.provider === providerId && !c.revokedAt);
  return live.find((c) => c.status === "healthy") ?? live[0];
}

/* ---------------------------- 34 Cloud accounts ---------------------------- */

export interface CurrentHosting {
  connectionId: string;
  /** "Zenith Sandbox", "Zenith managed", "Amazon Web Services" */
  provider: string;
  /** the connection's own label: "Kepler AWS" */
  label: string;
  /** provider region label, or the stored id when the provider does not list it; undefined when unknown */
  region?: string;
}

/** "Current · <provider> · <region>" for an environment, from `env.connectionId`. Null when the connection is unknown. */
export function currentHosting(
  providers: readonly ProviderLike[],
  connections: readonly ConnectionLike[],
  env: { connectionId: string; region?: string } | undefined
): CurrentHosting | null {
  if (!env) return null;
  const conn = connections.find((c) => c.id === env.connectionId);
  if (!conn) return null;
  const provider = providers.find((p) => p.id === conn.provider);
  return {
    connectionId: conn.id,
    provider: conn.provider === "zenith" ? "Zenith managed" : providerTitle(conn.provider, provider),
    label: conn.label,
    region: regionLabel(provider, conn.region),
  };
}

export type CloudAccountAction =
  /** point the environment at this connection — `env.setConnection` */
  | { kind: "select"; connectionId: string }
  /** the connection is already this environment's — open its health */
  | { kind: "view"; connectionId: string }
  /** the guided keyless AWS flow */
  | { kind: "connect"; href: string }
  /** record a Zenith-managed connection — `connection.createZenith` (plan names any blocker) */
  | { kind: "create-zenith" }
  /** nothing to do here (Planned, or no flow for this provider) */
  | { kind: "none" };

export interface CloudAccountRow {
  providerId: string;
  mark: ProviderMarkKind | null;
  title: string;
  description: string;
  availability: AvailabilityLabel | null;
  /** the connection this row stands for, when there is one */
  connectionId?: string;
  /** this environment deploys through this row's connection */
  current: boolean;
  action: CloudAccountAction;
  /** set when the row is not actionable for this person or this provider */
  disabledReason?: string;
}

export interface CloudAccountsInput {
  /** Server-derived display restriction. Actions independently enforce the profile. */
  awsOnly?: boolean;
  providers: readonly ProviderLike[];
  connections: readonly ConnectionLike[];
  /** the selected environment (project route); omit on the workspace list */
  env?: { connectionId: string; region?: string };
  role: WorkspaceRole | null | undefined;
}

/** Include installed upcoming clouds even before an account exists, plus existing connections. */
export function cloudAccountProviderIds(
  providers: readonly Pick<ProviderLike, "id">[],
  connections: readonly Pick<ConnectionLike, "provider" | "revokedAt">[]
): string[] {
  const connected = new Set(connections.filter((c) => !c.revokedAt).map((c) => c.provider as string));
  const extras = providers.map((p) => p.id).filter((id) =>
    !(DESIGN_PROVIDERS as readonly string[]).includes(id) && (connected.has(id) || isUpcomingCloudOption(id))
  );
  for (const id of connected) if (!extras.includes(id) && !(DESIGN_PROVIDERS as readonly string[]).includes(id)) extras.push(id);
  return ["zenith", ...extras, "aws", "gcp", "azure"];
}

/** The rows of 34, one per provider, each saying what choosing it does. */
export function cloudAccountRows({ providers, connections, env, role, awsOnly = false }: CloudAccountsInput): CloudAccountRow[] {
  const gate = hostingGate(role);
  return cloudAccountProviderIds(providers, connections).map((id): CloudAccountRow => {
    const provider = providers.find((p) => p.id === id);
    const availability = availabilityLabel(provider, id);
    const base = { providerId: id, mark: providerMarkFor(id), title: providerTitle(id, provider), availability };
    const planned = !provider || provider.availability === "planned";
    const currentConn = env ? connections.find((c) => c.id === env.connectionId && c.provider === id) : undefined;
    const conn = currentConn ?? connectionFor(connections, id);
    if (isUpcomingCloudOption(id, awsOnly)) {
      // Keep current account information available in Connection health, but
      // don't offer to select or reconnect an external cloud from this picker.
      return {
        ...base,
        description: "",
        availability: null,
        connectionId: conn?.id,
        current: Boolean(currentConn),
        action: { kind: "none" },
      };
    }


    if (planned && !conn) {
      return {
        ...base,
        description: unconnectedDescription(id, "planned"),
        current: false,
        action: { kind: "none" },
        disabledReason: provider
          ? "Planned — not available for deploys."
          : "This provider is not available in this installation.",
      };
    }

    if (conn) {
      const current = Boolean(env && env.connectionId === conn.id);
      const description =
        id === "zenith" || conn.label === base.title ? unconnectedDescription(id, provider?.availability) : conn.label;
      if (current || !env) return { ...base, description, connectionId: conn.id, current, action: { kind: "view", connectionId: conn.id } };
      return {
        ...base,
        description,
        connectionId: conn.id,
        current: false,
        action: { kind: "select", connectionId: conn.id },
        ...(gate ? { disabledReason: gate } : {}),
      };
    }

    if (id === "aws")
      return {
        ...base,
        description: unconnectedDescription("aws", provider?.availability),
        current: false,
        action: { kind: "connect", href: AWS_CONNECT_HREF },
        ...(gate ? { disabledReason: gate } : {}),
      };
    if (id === "zenith")
      return {
        ...base,
        description: unconnectedDescription("zenith", provider?.availability),
        current: false,
        action: { kind: "create-zenith" },
        ...(gate ? { disabledReason: gate } : {}),
      };
    return {
      ...base,
      description: unconnectedDescription(id, provider?.availability),
      current: false,
      action: { kind: "none" },
      disabledReason: "Connect this provider under Project settings → Connections.",
    };
  });
}

/* -------------------------- 46 Connection health --------------------------- */

export type PillTone = "ok" | "err" | "warn" | "info" | "idle";
export interface HealthPill {
  word: string;
  tone: PillTone;
}

/** The status a connection shows on 46 — never "Expired": keyless connections hold no session. */
export function connectionPill(conn: ConnectionLike, view?: PlatformViewLike): HealthPill {
  if (conn.revokedAt || view?.status === "revoked") return { word: "Revoked", tone: "idle" };
  if (view?.status === "failed") return { word: "Verification failed", tone: "err" };
  if (conn.status === "disconnected") return { word: "Verification failed", tone: "err" };
  if (conn.status === "degraded") return { word: "Needs attention", tone: "err" };
  if (conn.status === "connecting" || view?.status === "pending_verification") return { word: "Not verified yet", tone: "warn" };
  if (conn.provider === "zenith") return { word: "Managed", tone: "ok" };
  if (conn.provider === "sandbox") return { word: "Simulated", tone: "ok" };
  if (view?.status === "verified") return { word: "Verified", tone: "ok" };
  return { word: "Healthy", tone: "ok" };
}

/** One sentence under the pill on 46 state 2. Says what the check proved, never promises a session. */
export function connectionSentence(conn: ConnectionLike, view?: PlatformViewLike): string {
  const pill = connectionPill(conn, view);
  if (pill.word === "Revoked") return "This connection was revoked. Zenith can no longer act through it; running services are not touched.";
  if (pill.tone === "err")
    return view?.verificationDetail
      ? `${view.verificationDetail} This check did not change running services.`
      : "The last access check failed. This check did not change running services.";
  if (pill.tone === "warn") return "Access has not been verified yet. Deploys through it wait until a check passes.";
  if (conn.provider === "sandbox") return "Simulated: no cloud account is involved, and nothing is provisioned or billed.";
  if (conn.provider === "zenith") return "Zenith operates this infrastructure. Nothing of yours is granted or stored.";
  return "The last access check passed. Zenith checks again before each deploy.";
}

export type HealthRowLink =
  | { kind: "connection"; connectionId: string }
  | { kind: "connect"; href: string }
  | { kind: "cloud-accounts" }
  | { kind: "none" };

export interface HealthRow {
  key: string;
  providerId: string;
  mark: ProviderMarkKind | null;
  /** "Zenith", "Amazon Web Services" */
  title: string;
  /** the account label, "Zenith managed", or why there is none */
  subtitle: string;
  pill: HealthPill;
  connectionId?: string;
  link: HealthRowLink;
}

export interface HealthRowsInput {
  providers: readonly ProviderLike[];
  connections: readonly ConnectionLike[];
  /** platform views, when the platform list answered */
  views?: readonly PlatformViewLike[];
}

/** The platform view a product connection extends, matched by `platformConnectionId` or a shared id. */
export function platformViewOf(conn: ConnectionLike, views: readonly PlatformViewLike[] | undefined): PlatformViewLike | undefined {
  if (!views?.length) return undefined;
  return views.find((v) => v.provider === conn.provider && v.id === conn.platformConnectionId)
    ?? views.find((v) => v.provider === conn.provider && v.id === conn.id);
}

/** Control-plane-only accounts are real entries with no product record. */
function listedConnections(connections: HealthRowsInput["connections"], views: HealthRowsInput["views"]): ConnectionLike[] {
  const matched = new Set(connections.map(c => platformViewOf(c, views)?.id));
  return [...connections, ...(views ?? []).filter(v => !matched.has(v.id) && !connections.some(c => c.id === v.id)).map((v): ConnectionLike => ({
    id: v.id,
    provider: v.provider,
    label: v.label ?? providerTitle(v.provider),
    region: v.region ?? v.identity?.region ?? "",
    status: v.status === "verified" ? "healthy" : v.status === "pending_verification" ? "connecting" : "disconnected",
    revokedAt: v.revokedAt,
    // verifiedAt is the latest SUCCESS, not the timestamp of a subsequent failure.
    lastCheckedAt: v.status === "verified" ? v.verifiedAt : undefined,
    grantedPermissions: [],
  }))];
}

export function connectionHealth(data: HealthRowsInput): { rows: HealthRow[]; checkedAt?: string } {
  const connections = listedConnections(data.connections, data.views);
  return { rows: healthRows(data), checkedAt: lastCheckedAt(connections) };
}

/** The rows of 46 state 1: every connection, then each design provider that has none (Not connected / Planned). */
export function healthRows({ providers, connections: product, views }: HealthRowsInput): HealthRow[] {
  const connections = listedConnections(product, views);
  const rows: HealthRow[] = [];
  const order = cloudAccountProviderIds(providers, connections);
  const rank = (id: string) => {
    const at = order.indexOf(id);
    return at === -1 ? order.length : at;
  };
  const sorted = [...connections].sort((a, b) => rank(a.provider) - rank(b.provider) || a.label.localeCompare(b.label));
  for (const conn of sorted) {
    const provider = providers.find((p) => p.id === conn.provider);
    rows.push({
      key: conn.id,
      providerId: conn.provider,
      mark: providerMarkFor(conn.provider),
      title: conn.provider === "zenith" ? "Zenith" : providerTitle(conn.provider, provider),
      subtitle: conn.provider === "zenith" ? "Zenith managed" : conn.label,
      pill: connectionPill(conn, platformViewOf(conn, views)),
      connectionId: conn.id,
      link: { kind: "connection", connectionId: conn.id },
    });
  }
  for (const id of DESIGN_PROVIDERS) {
    if (connections.some((c) => c.provider === id && !c.revokedAt && platformViewOf(c, views)?.status !== "revoked")) continue;
    const provider = providers.find((p) => p.id === id);
    const planned = !provider || provider.availability === "planned";
    rows.push({
      key: `provider:${id}`,
      providerId: id,
      mark: providerMarkFor(id),
      title: id === "zenith" ? "Zenith" : providerTitle(id, provider),
      subtitle: planned ? "Planned — not available for deploys" : "No account connected",
      pill: planned ? { word: "Planned", tone: "idle" } : { word: "Not connected", tone: "idle" },
      link: planned ? { kind: "none" } : id === "aws" ? { kind: "connect", href: AWS_CONNECT_HREF } : { kind: "cloud-accounts" },
    });
  }
  return rows;
}

/** Connections "Check again" re-runs `connection.check` on: every one that is not revoked. */
export function checkableConnections<C extends ConnectionLike>(connections: readonly C[], awsOnly = false): C[] {
  return connections.filter((c) => !c.revokedAt && (!awsOnly || !isUpcomingCloudOption(c.provider, true)));
}

/* ------------------------- 46 state 2: one connection ----------------------- */

/** Providers where "Reconnect" means something: an account of the customer's, reached keylessly. */
const EXTERNAL_ACCOUNT = new Set(["aws", "gcp", "azure", "oci", "kubernetes"]);
export const offersReconnect = (providerId: string): boolean => EXTERNAL_ACCOUNT.has(providerId);

/** Only AWS connections have a deploy role (`deployRoleArn`); the row is hidden for every other provider. */
export const hasDeployRole = (providerId: string): boolean => providerId === "aws";

export interface ConnectionDetailView {
  connectionId: string;
  providerId: string;
  mark: ProviderMarkKind | null;
  /** H1: "Amazon Web Services" */
  title: string;
  /** "AWS · •••• 4821", or "Sandbox · Simulated region A" when no account id is known */
  subline: string;
  label: string;
  pill: HealthPill;
  sentence: string;
  checkedAt?: string;
  availability: AvailabilityLabel | null;
  /** last preflight snapshot */
  grantedPermissions: string[];
  /** what the provider declares today (metadata, not a live check) */
  declaredPermissions: string[];
  offersReconnect: boolean;
  showDeployRole: boolean;
  deployRole?: string;
  /** Whether the platform lifecycle action is the only check available. */
  platformOnly: boolean;
  revoked: boolean;
}

export function connectionDetail(
  connectionId: string,
  { providers, connections, views }: HealthRowsInput
): ConnectionDetailView | null {
  const conn = listedConnections(connections, views).find((c) => c.id === connectionId);
  if (!conn) return null;
  const provider = providers.find((p) => p.id === conn.provider);
  const view = platformViewOf(conn, views);
  const masked = maskAccountId(view?.identity?.accountId ?? view?.identity?.subscriptionId ?? view?.identity?.projectId);
  const where = masked ?? regionLabel(provider, view?.identity?.region || conn.region);
  const revoked = Boolean(conn.revokedAt || view?.status === "revoked");
  const platformOnly = !connections.some(c => c.id === connectionId);
  return {
    connectionId: conn.id,
    providerId: conn.provider,
    mark: providerMarkFor(conn.provider),
    title: conn.provider === "zenith" ? "Zenith managed" : providerTitle(conn.provider, provider),
    subline: [providerShortName(conn.provider), where].filter(Boolean).join(" · "),
    label: conn.label,
    pill: connectionPill(conn, view),
    sentence: connectionSentence(conn, view),
    checkedAt: view?.status === "verified" && view.verifiedAt && (!conn.lastCheckedAt || view.verifiedAt > conn.lastCheckedAt) ? view.verifiedAt : conn.lastCheckedAt,
    availability: availabilityLabel(provider, conn.provider),
    grantedPermissions: conn.grantedPermissions ?? [],
    declaredPermissions: conn.declaredPermissions ?? [],
    offersReconnect: offersReconnect(conn.provider) && !revoked,
    showDeployRole: hasDeployRole(conn.provider),
    deployRole: conn.provider === "aws" ? view?.identity?.deployRole : undefined,
    platformOnly,
    revoked,
  };
}
