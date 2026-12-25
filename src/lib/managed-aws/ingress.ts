/**
 * Host names on the shared load balancer.
 *
 * Zenith derives the host; nobody chooses it. The label ends with part of the environment key, so two environments cannot
 * derive the same host, and the database refuses a host that any other environment ever held. IAM cannot restrict which
 * host a listener rule names, so this module is the control: it reads every rule before it writes, refuses any other rule
 * that could match the host, and reads every rule again afterwards.
 */
import { CreateRuleCommand, DeleteRuleCommand, DescribeRulesCommand, DescribeTagsCommand, ElasticLoadBalancingV2Client, ModifyRuleCommand, type Rule } from "@aws-sdk/client-elastic-load-balancing-v2";
import { fnv1a } from "@/lib/providers/aws/drivers/shared/names";
import { isAwsError } from "./aws-errors";
import { ManagedAwsError } from "./errors";
import { TAG_KEY } from "./names";
import type { ManagedOperation } from "./session";
import type { ManagedAwsTarget } from "./target";

const MAX_PRIORITY = 50_000;
const ATTEMPTS = 4;

/** `<slug>-<12 hex of the key>.<app domain>`. The slug is cosmetic and cut to fit one DNS label. */
export function managedHost(target: Pick<ManagedAwsTarget, "names" | "config">, slug: string): string {
  const clean = slug.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "app";
  return `${/^xn-/.test(clean) ? `a${clean}` : clean}-${target.names.key.slice(4, 16)}.${target.config.appDomain}`;
}

export interface OwnedRule { arn: string; priority: number; hosts: string[]; targetGroupArn?: string; owner?: string; plain: boolean }

/** `*` and `?` are the load balancer's own wildcards. */
const matchesHost = (pattern: string, host: string): boolean =>
  new RegExp(`^${pattern.toLowerCase().replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`).test(host);

function summarize(rule: Rule): Omit<OwnedRule, "owner"> {
  const conditions = rule.Conditions ?? [];
  const host = conditions.filter(c => c.Field === "host-header");
  const hosts = host.flatMap(c => c.HostHeaderConfig?.Values ?? c.Values ?? []);
  const action = rule.Actions?.length === 1 ? rule.Actions[0] : undefined;
  const groups = action?.ForwardConfig?.TargetGroups;
  const targetGroupArn = action?.TargetGroupArn ?? (groups?.length === 1 ? groups[0].TargetGroupArn : undefined);
  return { arn: rule.RuleArn ?? "", priority: Number(rule.Priority), hosts, targetGroupArn, plain: conditions.length === 1 && host.length === 1 && action?.Type === "forward" && !!targetGroupArn && (groups?.length ?? 1) === 1 };
}

/** Every non-default rule with its owner. Throws when the default action is anything but a refusal. */
export async function readRules(elb: ElasticLoadBalancingV2Client, target: ManagedAwsTarget): Promise<OwnedRule[]> {
  const raw: Rule[] = [];
  let Marker: string | undefined;
  do {
    const page = await elb.send(new DescribeRulesCommand({ ListenerArn: target.config.httpsListenerArn, PageSize: 400, Marker }));
    raw.push(...(page.Rules ?? []));
    Marker = page.NextMarker;
  } while (Marker);
  const fallback = raw.filter(r => r.IsDefault);
  const refusal = fallback[0]?.Actions;
  if (fallback.length !== 1 || refusal?.length !== 1 || refusal[0].Type !== "fixed-response" || !/^4\d\d$/.test(refusal[0].FixedResponseConfig?.StatusCode ?? "")) throw new ManagedAwsError("host_conflict", "The load balancer does not refuse unmatched hosts, so no route was changed.");
  const rules = raw.filter(r => !r.IsDefault).map(summarize);
  const owners = new Map<string, string | undefined>();
  for (let i = 0; i < rules.length; i += 20) {
    const { TagDescriptions } = await elb.send(new DescribeTagsCommand({ ResourceArns: rules.slice(i, i + 20).map(r => r.arn) }));
    for (const d of TagDescriptions ?? []) owners.set(d.ResourceArn ?? "", d.Tags?.find(t => t.Key === TAG_KEY)?.Value);
  }
  return rules.map(r => ({ ...r, owner: owners.get(r.arn) }));
}

/** Rules of this environment. Refuses when any other rule could answer for `host`. */
function ownRules(rules: OwnedRule[], key: string, host: string): OwnedRule[] {
  const own = rules.filter(r => r.owner === key);
  if (rules.some(r => r.owner !== key && (r.hosts.length === 0 || r.hosts.some(h => matchesHost(h, host))))) throw new ManagedAwsError("host_conflict", "Another rule on the load balancer already answers for this host.");
  if (own.length > 1 || own.some(r => !r.plain || r.hosts.length !== 1 || r.hosts[0] !== host)) throw new ManagedAwsError("host_conflict", "This environment's load balancer rule is not the expected one.");
  return own;
}

export async function ensureRoute(op: ManagedOperation, input: { host: string; targetGroupArn: string }): Promise<{ ruleArn: string; priority: number }> {
  const { target } = op, key = target.names.key, { host, targetGroupArn } = input;
  if (!host.endsWith(`-${key.slice(4, 16)}.${target.config.appDomain}`) || host.slice(0, -target.config.appDomain.length - 1).includes(".")) throw new ManagedAwsError("invalid_input", "The host was not derived for this environment.");
  if (!targetGroupArn.includes(`:targetgroup/${key}-p`)) throw new ManagedAwsError("invalid_input", "The target group does not belong to this environment.");
  const Actions = [{ Type: "forward" as const, TargetGroupArn: targetGroupArn }];
  return op.step("route", async session => {
    const elb = session.client(ElasticLoadBalancingV2Client);
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const rules = await readRules(elb, target);
      const [own] = ownRules(rules, key, host);
      if (own && own.targetGroupArn !== targetGroupArn) await elb.send(new ModifyRuleCommand({ RuleArn: own.arn, Actions }));
      if (!own) {
        const used = new Set(rules.map(r => r.priority));
        let Priority = 1 + (parseInt(fnv1a(host), 16) % MAX_PRIORITY);
        while (used.has(Priority)) Priority = (Priority % MAX_PRIORITY) + 1;
        try {
          await elb.send(new CreateRuleCommand({ ListenerArn: target.config.httpsListenerArn, Priority, Conditions: [{ Field: "host-header", HostHeaderConfig: { Values: [host] } }], Actions, Tags: Object.entries(target.tags).map(([Key, Value]) => ({ Key, Value })) }));
        } catch (e) {
          if (isAwsError(e, "PriorityInUseException")) continue; // another environment took it; read again
          throw e;
        }
      }
      const [now] = ownRules(await readRules(elb, target), key, host);
      if (now?.targetGroupArn === targetGroupArn) return { ruleArn: now.arn, priority: now.priority };
      throw new ManagedAwsError("readback_failed", "The host rule could not be confirmed.");
    }
    throw new ManagedAwsError("host_conflict", "The load balancer rules kept changing; no route was written.");
  });
}

/** The environment's one route as the load balancer has it. Null when it has none; refuses a rule that is not the expected one. */
export async function readRoute(op: ManagedOperation, host: string): Promise<{ targetGroupArn: string } | null> {
  return op.step("observe", async session => {
    const [own] = ownRules(await readRules(session.client(ElasticLoadBalancingV2Client), op.target), op.target.names.key, host);
    return own?.targetGroupArn ? { targetGroupArn: own.targetGroupArn } : null;
  });
}

/** Deletes every rule tagged for this environment and confirms none is left. */
export async function removeRoute(op: ManagedOperation): Promise<{ removed: number }> {
  const { target } = op;
  return op.step("teardown.route", async session => {
    const elb = session.client(ElasticLoadBalancingV2Client);
    const own = (await readRules(elb, target)).filter(r => r.owner === target.names.key);
    for (const r of own) await elb.send(new DeleteRuleCommand({ RuleArn: r.arn })).catch(e => { if (!isAwsError(e, "RuleNotFoundException")) throw e; });
    if ((await readRules(elb, target)).some(r => r.owner === target.names.key)) throw new ManagedAwsError("readback_failed", "A host rule is still present.");
    return { removed: own.length };
  });
}
