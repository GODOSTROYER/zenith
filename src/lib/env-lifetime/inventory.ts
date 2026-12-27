/**
 * What is really in a connected AWS account under Zenith's tags, compared with Zenith's records.
 *
 * It reads through the observe role and never changes or deletes anything. A denied, partial or failed read is recorded
 * as `unreadable`, which holds new deployments to that connection (`zenith_environment_start_block`).
 *
 * Limits: the AWS tagging API lists tagged resources only, does not cover every service, and can lag by minutes in both
 * directions, so a resource deleted a moment ago can still be listed.
 */
import { GetResourcesCommand, ResourceGroupsTaggingAPIClient } from "@aws-sdk/client-resource-groups-tagging-api";
import type { AwsSession } from "@/lib/credentials/types";
import { classifyAwsError } from "@/lib/providers/aws/drivers/shared/errors";
import { paginate } from "@/lib/providers/aws/drivers/shared/paginate";
import { fromAwsTagList, TAG_ENVIRONMENT, TAG_MANAGED, TAG_RESOURCE, TAG_WORKSPACE } from "@/lib/providers/aws/drivers/shared/tags";
import { environmentLifetime } from "./lifetime";

/** Global services (CloudFront, IAM, Route 53) are listed from this region. */
const GLOBAL_REGION = "us-east-1";
const MAX_PAGES = 50;
const REPORT_LIMIT = 500;

export type InventoryClass = "owned" | "expired" | "orphaned" | "unknown";
export interface TaggedResource { arn: string; region: string; tags: Record<string, string> }
export interface InventoryItem { arn: string; region: string; class: InventoryClass; environmentId?: string; address?: string; why: string }
export interface InventoryRecords {
  /** the environments these tags name, as Zenith records them now */
  environments: ReadonlyMap<string, { id: string; connectionId?: string; expiresAt?: string }>;
  /** environment id → resource address → recorded status, deleted ones included */
  resources: ReadonlyMap<string, ReadonlyMap<string, string>>;
}
export interface InventoryReading {
  workspaceId: string;
  connectionId: string;
  outcome: "complete" | "unreadable";
  observedAt: string;
  accountId?: string;
  regions: string[];
  counts: Record<InventoryClass, number>;
  reason?: string;
  report: { items: InventoryItem[]; omitted: number };
}

/** One tagged resource against Zenith's records. Anything the records do not settle is `unknown`, never `owned`. */
export function classifyResource(r: TaggedResource, scope: { workspaceId: string; connectionId: string }, records: InventoryRecords, now: Date): InventoryItem {
  const environmentId = r.tags[TAG_ENVIRONMENT] || undefined;
  const address = r.tags[TAG_RESOURCE] || undefined;
  const as = (cls: InventoryClass, why: string): InventoryItem => ({ arn: r.arn, region: r.region, class: cls, ...(environmentId ? { environmentId } : {}), ...(address ? { address } : {}), why });
  if (r.tags[TAG_WORKSPACE] !== scope.workspaceId) return as("unknown", "Tagged for a different workspace, or for none.");
  if (!environmentId) return as("unknown", "Has no environment tag.");
  const env = records.environments.get(environmentId);
  if (!env) return as("orphaned", "Its environment no longer exists in Zenith.");
  if (env.connectionId !== scope.connectionId) return as("unknown", "Its environment now uses a different connection.");
  const status = address ? records.resources.get(environmentId)?.get(address) : undefined;
  if (status === "deleted") return as("orphaned", "Zenith recorded it as deleted, but AWS still lists it.");
  if (["expired", "invalid"].includes(environmentLifetime(env, now.getTime()).state)) return as("expired", "Its environment has expired and waits for a teardown review.");
  if (!status) return as("unknown", address ? "Zenith has no record of this resource." : "Has no resource tag.");
  return as("owned", "Matches a recorded resource in a current environment.");
}

/** Every resource tagged `zenith:managed=true` in the given regions. Throws if any page is denied, fails or is left unread. */
export async function listTaggedResources(session: Pick<AwsSession, "client">, regions: readonly string[], signal: AbortSignal): Promise<TaggedResource[]> {
  const found = new Map<string, TaggedResource>();
  for (const region of regions) {
    const client = session.client(ResourceGroupsTaggingAPIClient, { region });
    const { items, truncated } = await paginate(async (token) => {
      const page = await client.send(new GetResourcesCommand({
        TagFilters: [{ Key: TAG_MANAGED, Values: ["true"] }], ResourcesPerPage: 100, ...(token ? { PaginationToken: token } : {}),
      }), { abortSignal: signal });
      if (!Array.isArray(page.ResourceTagMappingList)) throw new Error("AWS returned a page without a resource list.");
      return { items: page.ResourceTagMappingList, next: page.PaginationToken || undefined };
    }, { maxPages: MAX_PAGES, signal });
    if (truncated) throw new InventoryIncompleteError();
    for (const item of items) {
      if (!item.ResourceARN) throw new Error("AWS returned a resource without an ARN.");
      found.set(item.ResourceARN, { arn: item.ResourceARN, region, tags: fromAwsTagList(item.Tags) });
    }
  }
  return [...found.values()];
}

export class InventoryIncompleteError extends Error {
  constructor() { super("The account has more tagged resources than one inventory reads."); this.name = "InventoryIncompleteError"; }
}

export interface InventoryTarget { workspaceId: string; connectionId: string; regions: string[] }
export interface InventoryPorts {
  /** run `fn` with an observe session for this connection; must refuse anything else */
  withObserveSession<T>(target: InventoryTarget, signal: AbortSignal, fn: (session: Pick<AwsSession, "client" | "accountId">) => Promise<T>): Promise<T>;
  records(target: InventoryTarget, environmentIds: string[]): Promise<InventoryRecords>;
}

const NONE = { owned: 0, expired: 0, orphaned: 0, unknown: 0 };
const RANK: Record<InventoryClass, number> = { orphaned: 0, expired: 1, unknown: 2, owned: 3 };

function unreadableReason(error: unknown, signal: AbortSignal): string {
  if (error instanceof InventoryIncompleteError) return "too_many_resources";
  if (error instanceof Error && error.name === "CredentialDeniedError") return "session_refused";
  const { kind } = classifyAwsError(error, signal);
  return kind === "inaccessible" ? "access_denied" : kind === "throttled" ? "throttled" : kind === "aborted" ? "timed_out" : "read_failed";
}

/** One reading. Never throws: whatever goes wrong becomes an `unreadable` reading with a fixed reason code. */
export async function takeInventory(target: InventoryTarget, ports: InventoryPorts, options: { now?: () => Date; timeoutMs?: number } = {}): Promise<InventoryReading> {
  const now = options.now ?? (() => new Date());
  const observedAt = now().toISOString();
  const regions = [...new Set([...target.regions, GLOBAL_REGION])].sort();
  const base = { workspaceId: target.workspaceId, connectionId: target.connectionId, observedAt, regions };
  const signal = AbortSignal.timeout(options.timeoutMs ?? 12_000);
  try {
    const { found, accountId } = await ports.withObserveSession(target, signal, async (session) => ({ found: await listTaggedResources(session, regions, signal), accountId: session.accountId }));
    // Records are read after AWS, so a resource created during the listing is already recorded.
    const environmentIds = [...new Set(found.filter((r) => r.tags[TAG_WORKSPACE] === target.workspaceId).map((r) => r.tags[TAG_ENVIRONMENT]).filter(Boolean))];
    const records = await ports.records(target, environmentIds);
    const items = found.map((r) => classifyResource(r, target, records, now())).sort((a, b) => RANK[a.class] - RANK[b.class] || (a.arn < b.arn ? -1 : 1));
    const counts = { ...NONE };
    for (const item of items) counts[item.class]++;
    return { ...base, outcome: "complete", accountId, counts, report: { items: items.slice(0, REPORT_LIMIT), omitted: Math.max(0, items.length - REPORT_LIMIT) } };
  } catch (error) {
    return { ...base, outcome: "unreadable", counts: { ...NONE }, reason: unreadableReason(error, signal), report: { items: [], omitted: 0 } };
  }
}
