/**
 * How large one private-beta environment may be: service sizes, replicas, instance classes and storage.
 *
 * Checked when a draft changes (only a NEW or WORSE excess is refused, so an older oversized draft can always be reduced)
 * and again when a deployment is admitted (any excess is refused). Pure module.
 */
import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import type { AnyManifest } from "@/lib/domain/types";

export const BETA_CEILINGS = {
  sizes: ["nano", "small"],
  replicasPerService: 2,
  /** all managed services together, so many small services cannot add up to a large bill */
  tasksPerEnvironment: 4,
  managedResources: 2,
  /** other AWS types (an EKS control plane, for example) have a fixed monthly cost no size limit reaches */
  nativeAwsTypes: ["aws:sns_topic", "aws:dynamodb_table", "aws:kms_key", "aws:ebs_volume"],
  storageGb: 20,
  instanceClasses: ["db.t4g.micro", "db.t4g.small", "db.t3.micro", "db.t3.small", "cache.t4g.micro", "cache.t4g.small", "cache.t3.micro", "cache.t3.small", "t4g.nano", "t4g.micro", "t4g.small", "t3.nano", "t3.micro", "t3.small"],
} as const;

const SIZE_ORDER = ["nano", "small", "standard", "performance"];
const CLASS_KEY = /^(instance|node|machine|db_?instance|cache_?node)_?(class|types?|sku|size)$/i;
const COUNT_KEY = /^(replicas|.*(replica|node|instance|cluster)_?(count|s)|(num|desired|min|max|number_?of).*(count|size|capacity|replicas|nodes|clusters|instances|concurrency)|provisioned_?concurrency)$/i;
const STORAGE_KEY = /^(size_?gi?b|allocated_?storage|max_?allocated_?storage|storage|volume|root_?volume|disk).*(gb|gib|size)?$/i;

export interface CeilingExcess {
  /** what is too large, stable across edits of the same thing */
  key: string;
  /** larger is worse; compared with the draft before an edit */
  amount: number;
  message: string;
}

const list = (values: readonly string[]): string => values.join(" or ");

function scan(where: string, label: string, value: unknown, out: CeilingExcess[], depth = 0): void {
  if (depth > 12) { out.push({ key: `${where}:depth`, amount: 1, message: `${label} has settings that are nested too deeply to check.` }); return; }
  if (Array.isArray(value)) { value.forEach((v, i) => scan(`${where}.${i}`, label, v, out, depth + 1)); return; }
  if (value === null || typeof value !== "object") return;
  for (const [key, v] of Object.entries(value)) {
    const at = `${where}.${key}`;
    if (CLASS_KEY.test(key)) {
      for (const [i, item] of [v].flat().entries()) if (!classAllowed(item))
        out.push({ key: `${at}:class:${i}:${String(item)}`, amount: 1, message: classMessage(label, String(item)) });
    } else if (COUNT_KEY.test(key) && isNumeric(v)) {
      if (!(Number(v) <= BETA_CEILINGS.replicasPerService)) out.push({ key: at, amount: Number(v), message: `${label} asks for ${String(v)} in "${key}". The beta allows up to ${BETA_CEILINGS.replicasPerService}.` });
    } else if (STORAGE_KEY.test(key) && isNumeric(v)) {
      if (!(Number(v) <= BETA_CEILINGS.storageGb)) out.push({ key: at, amount: Number(v), message: `${label} asks for ${String(v)} GB of storage. The beta allows up to ${BETA_CEILINGS.storageGb} GB.` });
    } else scan(at, label, v, out, depth + 1);
  }
}
const isNumeric = (v: unknown): boolean => typeof v === "number" || (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)));
const classAllowed = (v: unknown): boolean => typeof v === "string" && (BETA_CEILINGS.instanceClasses as readonly string[]).includes(v);
const classMessage = (label: string, value: string): string => `${label} uses instance class "${value}", which is not available in the beta. Use a small T3 or T4g class such as db.t4g.micro.`;

/** Everything in this system above the beta ceilings. Referenced and external nodes cost Zenith nothing and are skipped. */
export function betaCeilingExcess(manifest: AnyManifest): CeilingExcess[] {
  const out: CeilingExcess[] = [];
  const services = manifest.services.filter((s) => s.ownership === "managed");
  const resources = manifest.resources.filter((r) => r.ownership === "managed");
  for (const node of [...services, ...resources]) {
    if (!(BETA_CEILINGS.sizes as readonly string[]).includes(node.size))
      out.push({ key: `size:${node.id}`, amount: Math.max(SIZE_ORDER.indexOf(node.size), 1), message: `${node.name} uses size "${node.size}". The beta allows ${list(BETA_CEILINGS.sizes)}.` });
  }
  for (const s of services) if (!(s.replicas <= BETA_CEILINGS.replicasPerService))
    out.push({ key: `replicas:${s.id}`, amount: s.replicas, message: `${s.name} asks for ${s.replicas} replicas. The beta allows up to ${BETA_CEILINGS.replicasPerService} per service.` });
  const tasks = services.reduce((n, s) => n + s.replicas, 0);
  if (tasks > BETA_CEILINGS.tasksPerEnvironment)
    out.push({ key: "tasks", amount: tasks, message: `This system runs ${tasks} replicas in total. The beta allows up to ${BETA_CEILINGS.tasksPerEnvironment} per environment.` });
  if (resources.length > BETA_CEILINGS.managedResources)
    out.push({ key: "resources", amount: resources.length, message: `This system has ${resources.length} managed resources. The beta allows up to ${BETA_CEILINGS.managedResources}.` });
  for (const r of resources) scan(`resource:${r.id}`, r.name, r.config, out);
  if (manifest.version === 2) {
    const aws = manifest.providerConfig?.aws;
    if (aws?.natGateways === "per_az") out.push({ key: "nat", amount: 1, message: "One NAT gateway per zone is not available in the beta. Use a single gateway or none." });
    if (aws?.multiAz) out.push({ key: "multiAz", amount: 1, message: "Multi-zone databases are not available in the beta." });
    for (const [name, value] of Object.entries(aws?.instanceClassOverrides ?? {})) if (!classAllowed(value))
      out.push({ key: `override:${name}:${value}`, amount: 1, message: classMessage(name, value) });
    for (const native of manifest.native ?? []) {
      if (native.provider === "aws" && !(BETA_CEILINGS.nativeAwsTypes as readonly string[]).includes(native.type))
        out.push({ key: `native:${native.id}:${native.type}`, amount: 1, message: `${native.id} uses ${native.type}, which is not available in the beta.` });
      scan(`native:${native.id}`, native.id, native.config, out);
    }
  }
  return out;
}

const sentence = (found: CeilingExcess[]): string | undefined =>
  found.length ? `${found.slice(0, 3).map((e) => e.message).join(" ")}${found.length > 3 ? ` ${found.length - 3} more limit(s) are exceeded.` : ""}` : undefined;

/** Admission: refuse any excess. Undefined means the system fits, or the beta profile is off. */
export function betaCeilingBlock(manifest: AnyManifest, beta: boolean = awsPrivateBetaEnabled()): string | undefined {
  return beta ? sentence(betaCeilingExcess(manifest)) : undefined;
}

/** Draft edit: refuse only what this edit adds or makes larger. */
export function betaCeilingEditBlock(before: AnyManifest, after: AnyManifest, beta: boolean = awsPrivateBetaEnabled()): string | undefined {
  if (!beta) return undefined;
  const had = new Map(betaCeilingExcess(before).map((e) => [e.key, e.amount]));
  return sentence(betaCeilingExcess(after).filter((e) => !(e.amount <= (had.get(e.key) ?? -1))));
}
