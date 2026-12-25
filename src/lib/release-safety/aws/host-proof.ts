/**
 * Proof that a hostname serves an approved image on AWS, chained through provider evidence:
 *
 *   dns            Route 53 says the host is an alias of this environment's load balancer, and lists no other
 *                  address for it (an AAAA record would send IPv6 visitors somewhere this check never looked)
 *   load_balancer  the load balancer carries this environment's tags and is active
 *   listener       one HTTPS listener on 443, and the serials of the certificates attached to it
 *   rule           evaluating the listener's rules in priority order, the FIRST rule that can match the host and
 *                  path forwards to exactly one target group
 *   target_group   that target group is one the ECS service registers this workload's container in
 *   tasks          the service's running tasks all report the approved digest (ecs-serving.ts)
 *   targets        at least one target is healthy, and every target that is not draining is one of those tasks
 *   https          an independent request reaches that load balancer, with that listener's certificate, and the
 *                  hostname resolves to no address outside it
 *
 * The chain is read before AND after the HTTPS request and must be identical, so the request falls inside one
 * unchanged state. `PROOF_STATEMENT` in ../serving.ts is the exact claim, including what is not proven.
 * Read-only; needs only the observe role.
 */
import { ACMClient, DescribeCertificateCommand } from "@aws-sdk/client-acm";
import { DescribeListenerCertificatesCommand, DescribeListenersCommand, DescribeRulesCommand, DescribeTargetHealthCommand, ElasticLoadBalancingV2Client, type Action, type Rule } from "@aws-sdk/client-elastic-load-balancing-v2";
import { ListResourceRecordSetsCommand, Route53Client } from "@aws-sdk/client-route-53";
import { digest } from "@/lib/controlplane/digest";
import { findLoadBalancer } from "@/lib/providers/aws/drivers/network/alb-lookup";
import { comparableDnsName, route53RecordDriver } from "@/lib/providers/aws/drivers/network/route53-record";
import { normalizeZoneName } from "@/lib/providers/aws/drivers/network/route53-zone";
import { paginate } from "@/lib/providers/aws/drivers/shared";
import type { DnsRecordSpec, LoadBalancerSpec } from "@/lib/resources/specs";
import { judgeHttps, normalizeSerial, requestOverHttps, resolveAll, type HttpsCheckOptions } from "../https-check";
import type { HostProof, HostProofInput, ProofLink } from "../serving";
import { readEcsServing } from "./ecs-serving";
import { EvidenceUnavailable, pause, read, type AwsEvidenceContext, type EvidenceTiming } from "./support";

export interface HostProofOptions extends HttpsCheckOptions {
  /** sha256 of a known benign response for the checked path, when one is configured */
  knownResponseDigest?(input: HostProofInput): string | undefined;
}

/* ------------------------------ listener rules ----------------------------- */

function wildcard(pattern: string, value: string): boolean {
  const source = [...pattern].map((c) => (c === "*" ? ".*" : c === "?" ? "." : c.replace(/[\\^$.|+()[\]{}]/g, "\\$&"))).join("");
  return new RegExp(`^${source}$`, "s").test(value);
}

/** Whether a rule matches a plain GET for (host, path). `maybe` = it depends on something this check does not send or model. */
export function ruleMatches(rule: Rule, host: string, path: string): "yes" | "no" | "maybe" {
  let answer: "yes" | "maybe" = "yes";
  for (const c of rule.Conditions ?? []) {
    const regex = (c.HostHeaderConfig as { RegexValues?: string[] } | undefined)?.RegexValues ?? (c.PathPatternConfig as { RegexValues?: string[] } | undefined)?.RegexValues;
    const values = regex?.length ? undefined : c.Field === "host-header" ? c.HostHeaderConfig?.Values ?? c.Values : c.Field === "path-pattern" ? c.PathPatternConfig?.Values ?? c.Values : undefined;
    if (!values?.length) {
      answer = "maybe";
      continue;
    }
    const hit = c.Field === "host-header" ? values.some((v) => wildcard(v.toLowerCase(), host.toLowerCase())) : values.some((v) => wildcard(v, path));
    if (!hit) return "no";
  }
  return answer;
}

type Forward = { targetGroupArn: string } | { problem: ProofLink };
const ruleLink = (verdict: ProofLink["verdict"], code: string, detail: string): ProofLink => ({ step: "rule", verdict, code, detail });

function forwardOf(actions: readonly Action[] | undefined, path: string): Forward {
  if (actions?.length !== 1 || actions[0].Type !== "forward") return { problem: ruleLink("contradicted", "not_forwarded", `The listener does not forward ${path} to a service.`) };
  const [a] = actions;
  const groups = a.ForwardConfig?.TargetGroups?.filter((g) => (g.Weight ?? 1) > 0).map((g) => g.TargetGroupArn) ?? [a.TargetGroupArn];
  if (groups.length !== 1 || !groups[0]) return { problem: ruleLink("unproven", "split_traffic", `The listener splits ${path} between target groups.`) };
  return { targetGroupArn: groups[0] };
}

/** The target group the listener sends (host, path) to, by evaluating rules in the order the load balancer does. */
export function routedTargetGroup(rules: readonly Rule[], host: string, path: string): Forward {
  const priority = (r: Rule) => (r.IsDefault || r.Priority === "default" ? Infinity : Number(r.Priority));
  for (const rule of [...rules].sort((a, b) => priority(a) - priority(b))) {
    const match = ruleMatches(rule, host, path);
    if (match === "no") continue;
    // a rewrite (transform) changes what the service receives, so the path checked is not the path served
    if (match === "maybe" || (rule as { Transforms?: unknown[] }).Transforms?.length) return { problem: ruleLink("unproven", "conditional_rule", `A listener rule for ${path} depends on conditions this check does not evaluate.`) };
    return forwardOf(rule.Actions, path);
  }
  return { problem: ruleLink("contradicted", "not_forwarded", `No listener rule matches ${path}.`) };
}

/* --------------------------------- the chain ------------------------------- */

interface Chain {
  links: ProofLink[];
  servedDigest?: string;
  complete?: { loadBalancerName: string; certificateSerials: ReadonlySet<string>; fingerprint: string };
}

class Broken extends Error {
  constructor(readonly link: ProofLink) {
    super(link.code);
  }
}

/** Record types that give a client an address, or another name to get one from. */
const ADDRESS_RECORDS = new Set(["A", "AAAA", "CNAME", "HTTPS", "SVCB"]);
const NOT_SERVING = new Set(["draining", "unused"]);

async function readChain(ctx: AwsEvidenceContext, input: HostProofInput, timing: EvidenceTiming): Promise<Chain> {
  const links: ProofLink[] = [];
  let step: ProofLink["step"] = "dns";
  let servedDigest: string | undefined;
  const stop = (verdict: ProofLink["verdict"], code: string, detail: string): never => {
    throw new Broken({ step, verdict, code, detail });
  };
  const ok = (code: string, detail: string) => void links.push({ step, verdict: "proven", code, detail });
  try {
    const elb = ctx.session.client(ElasticLoadBalancingV2Client);
    const options = { abortSignal: ctx.signal };

    const record = input.graph.nodes.find((n) => n.kind === "dns_record" && n.ownership === "managed" && String((n.spec as Partial<DnsRecordSpec>).name).toLowerCase() === input.host);
    const lbNode = input.graph.nodes.find((n) => n.kind === "load_balancer" && n.ownership === "managed" && ((n.spec as Partial<LoadBalancerSpec>).routes ?? []).some((r) => r.host.toLowerCase() === input.host && r.tls && r.target === input.service.address));
    if (!record || !lbNode) throw new Broken({ step, verdict: "unproven", code: "not_managed", detail: "The hostname is not a managed record of a managed load balancer route." });
    const alias = await route53RecordDriver.observe!(ctx, record, record.externalRef);
    const target = alias.attributes.target;
    if (alias.presence === "missing") stop("contradicted", "record_missing", "The hosted zone has no such record.");
    if (alias.presence !== "present" || target?.state !== "known") stop("unproven", "record_unreadable", "The hostname's record could not be read.");
    else if (target.value !== lbNode.address) stop("contradicted", "points_elsewhere", "The hostname's record does not point at this environment's load balancer.");
    const { hostedZoneId, aliasTargetDnsName } = (alias.native ?? {}) as { hostedZoneId?: unknown; aliasTargetDnsName?: unknown };
    if (typeof hostedZoneId !== "string" || typeof aliasTargetDnsName !== "string") throw new Broken({ step, verdict: "unproven", code: "record_unreadable", detail: "The hostname's record could not be read." });
    const r53 = ctx.session.client(Route53Client);
    const listed = await read(ctx, "The hostname's records", timing, () => r53.send(new ListResourceRecordSetsCommand({ HostedZoneId: hostedZoneId, StartRecordName: input.host, MaxItems: 100 }), options));
    const sets = listed.ResourceRecordSets ?? [];
    const named = sets.filter((r) => normalizeZoneName(r.Name) === input.host);
    if (listed.IsTruncated && named.length === sets.length) stop("unproven", "too_many_records", "The hostname has more records than can be checked.");
    if (named.some((r) => ADDRESS_RECORDS.has(r.Type ?? "") && (!r.AliasTarget?.DNSName || comparableDnsName(r.AliasTarget.DNSName) !== comparableDnsName(aliasTargetDnsName)))) {
      stop("unproven", "another_record", "The hostname has another address record that does not point at this environment's load balancer.");
    }
    ok("alias", `${input.host} is an alias of ${lbNode.address} and has no other address record.`);

    step = "load_balancer";
    const found = await read(ctx, "The load balancer", timing, () => findLoadBalancer(ctx, elb, lbNode.address, lbNode.externalRef));
    const lb = found.lb;
    if (!lb?.LoadBalancerArn || !lb.DNSName) throw new Broken({ step, verdict: "unproven", code: "not_identified", detail: "The load balancer could not be identified." });
    if (lb.State?.Code !== "active") stop("unproven", "not_active", "The load balancer is not active.");
    ok("active", "One active load balancer carries this environment's tags.");

    step = "listener";
    const listeners = await read(ctx, "The listeners", timing, () => paginate(async (m) => {
      const r = await elb.send(new DescribeListenersCommand({ LoadBalancerArn: lb.LoadBalancerArn, Marker: m }), options);
      return { items: r.Listeners ?? [], next: r.NextMarker };
    }, { maxPages: 3, signal: ctx.signal }));
    const secure = listeners.items.filter((l) => l.Port === 443);
    const listenerArn = secure[0]?.ListenerArn;
    if (secure.length !== 1 || secure[0].Protocol !== "HTTPS" || !listenerArn) throw new Broken({ step, verdict: "contradicted", code: "no_https_listener", detail: "The load balancer has no HTTPS listener on port 443." });
    const attached = await read(ctx, "The listener's certificates", timing, () => paginate(async (m) => {
      const r = await elb.send(new DescribeListenerCertificatesCommand({ ListenerArn: listenerArn, Marker: m }), options);
      return { items: r.Certificates ?? [], next: r.NextMarker };
    }, { maxPages: 3, signal: ctx.signal }));
    const certificateSerials = new Set<string>();
    const acm = ctx.session.client(ACMClient);
    for (const arn of new Set(attached.items.map((c) => c.CertificateArn).filter((a): a is string => !!a && a.includes(":acm:")))) {
      const cert = (await read(ctx, "A certificate", timing, () => acm.send(new DescribeCertificateCommand({ CertificateArn: arn }), options))).Certificate;
      if (cert?.Status === "ISSUED" && cert.Serial) certificateSerials.add(normalizeSerial(cert.Serial));
    }
    if (certificateSerials.size === 0) stop("unproven", "certificate_unidentified", "The listener's certificate could not be identified.");
    ok("https", "One HTTPS listener with an issued certificate.");

    step = "rule";
    const rules = await read(ctx, "The listener rules", timing, () => paginate(async (m) => {
      const r = await elb.send(new DescribeRulesCommand({ ListenerArn: listenerArn, Marker: m, PageSize: 100 }), options);
      return { items: r.Rules ?? [], next: r.NextMarker };
    }, { maxPages: 5, signal: ctx.signal }));
    if (rules.truncated) stop("unproven", "too_many_rules", "The listener has more rules than can be checked.");
    const groups = new Set<string>();
    for (const path of new Set([input.path, input.urlPath])) {
      const forward = routedTargetGroup(rules.items, input.host, path);
      if ("problem" in forward) throw new Broken(forward.problem);
      groups.add(forward.targetGroupArn);
    }
    if (groups.size !== 1) stop("unproven", "different_services", "The checked path and the published path reach different services.");
    const [targetGroupArn] = groups;
    ok("forwards", "The checked and published paths are forwarded to one target group.");

    step = "tasks";
    const serving = await readEcsServing(ctx, input.service, timing);
    if (serving.state === "unknown") throw new Broken({ step, verdict: "unproven", code: serving.code, detail: serving.detail });
    servedDigest = serving.digest;
    if (serving.digest !== input.approvedDigest) stop("contradicted", "different_digest", "The running tasks report a different image than the approved one.");
    ok("approved_digest", `${serving.tasks.length} running task(s) report the approved image digest.`);

    step = "target_group";
    const registration = serving.loadBalancers.find((l) => l.targetGroupArn === targetGroupArn && l.containerName === serving.containerName);
    if (!registration) throw new Broken({ step, verdict: "contradicted", code: "another_service", detail: "The listener forwards to a target group this service does not register in." });
    ok("registered", "The service registers this workload's container in that target group.");

    step = "targets";
    const health = await read(ctx, "The target health", timing, () => elb.send(new DescribeTargetHealthCommand({ TargetGroupArn: targetGroupArn }), options));
    const eligible = (health.TargetHealthDescriptions ?? []).filter((t) => !NOT_SERVING.has(t.TargetHealth?.State ?? ""));
    const addresses = new Set(serving.tasks.map((t) => t.ip));
    if (addresses.has(undefined)) stop("unproven", "task_address_missing", "A running task reports no address to match with its target.");
    if (eligible.some((t) => !addresses.has(t.Target?.Id) || t.Target?.Port !== registration.containerPort)) stop("unproven", "unknown_target", "The target group has a target that is not one of the service's running tasks.");
    const healthy = eligible.filter((t) => t.TargetHealth?.State === "healthy");
    if (healthy.length === 0) stop("unproven", "no_healthy_target", "The target group has no healthy target.");
    ok("healthy", `${healthy.length} healthy target(s); every eligible target is one of those tasks.`);

    const fingerprint = digest({ lb: lb.LoadBalancerArn, listenerArn, targetGroupArn, deployment: serving.deploymentId, digest: serving.digest, tasks: serving.tasks.map((t) => t.taskArn).sort(), targets: eligible.map((t) => t.Target?.Id).sort(), serials: [...certificateSerials].sort() });
    return { links, servedDigest, complete: { loadBalancerName: lb.DNSName, certificateSerials, fingerprint } };
  } catch (error) {
    if (error instanceof Broken) return { links: [...links, error.link], servedDigest };
    if (error instanceof EvidenceUnavailable) return { links: [...links, { step, verdict: "unproven", code: error.code, detail: error.message }], servedDigest };
    throw error;
  }
}

async function addressesOf(name: string, opts: HttpsCheckOptions): Promise<Set<string>> {
  const out = new Set<string>();
  // Each answer is a sample of the load balancer's addresses; ask more than once.
  for (let n = 0; n < 3; n++) for (const a of await (opts.resolve ?? resolveAll)(name).catch(() => [])) out.add(a.address);
  return out;
}

async function proveOnce(ctx: AwsEvidenceContext, input: HostProofInput, opts: HostProofOptions, timing: EvidenceTiming): Promise<Omit<HostProof, "attempts" | "checkedAt">> {
  const base = { host: input.host, path: input.path, urlPath: input.urlPath };
  const before = await readChain(ctx, input, timing);
  const served = before.servedDigest ? { servedDigest: before.servedDigest } : {};
  if (!before.complete) return { ...base, ...served, verdict: before.links.at(-1)!.verdict, links: before.links };

  const seen = await requestOverHttps(input.host, input.path, opts);
  const hostAddresses = await (opts.resolve ?? resolveAll)(input.host).catch(() => []);
  const loadBalancerAddresses = await addressesOf(before.complete.loadBalancerName, opts);
  const { link, https } = judgeHttps(seen, {
    host: input.host,
    path: input.path,
    loadBalancerAddresses,
    hostAddresses: hostAddresses.map((a) => a.address),
    certificateSerials: before.complete.certificateSerials,
    healthPath: input.healthPath,
    knownResponseDigest: opts.knownResponseDigest?.(input),
  });
  const links = [...before.links, link];
  if (link.verdict !== "proven") return { ...base, ...served, verdict: link.verdict, links, ...(https ? { https } : {}) };

  const after = await readChain(ctx, input, timing);
  if (!after.complete) return { ...base, ...(after.servedDigest ? { servedDigest: after.servedDigest } : {}), verdict: after.links.at(-1)!.verdict, links: [...links, after.links.at(-1)!], ...(https ? { https } : {}) };
  if (after.complete.fingerprint !== before.complete.fingerprint) {
    return { ...base, ...served, verdict: "unproven", links: [...links, { step: "tasks", verdict: "unproven", code: "changed_while_checking", detail: "The service or its routing changed while the hostname was being checked." }], ...(https ? { https } : {}) };
  }
  return { ...base, ...served, verdict: "proven", links, ...(https ? { https } : {}) };
}

/** Prove one hostname, taking the whole chain again a bounded number of times while DNS, targets and rules settle. */
export async function proveAwsHost(ctx: AwsEvidenceContext, input: HostProofInput, opts: HostProofOptions = {}, timing: EvidenceTiming = {}): Promise<HostProof> {
  const attempts = Math.max(1, timing.settleAttempts ?? 5);
  // the ECS reading inside the chain is retried by this loop, not twice
  const inner = { ...timing, settleAttempts: 1 };
  for (let n = 1; ; n++) {
    const proof = await proveOnce(ctx, input, opts, inner);
    if (proof.verdict === "proven" || n >= attempts || ctx.signal.aborted) return { ...proof, attempts: n, checkedAt: ctx.now().toISOString() };
    await pause(ctx, timing);
  }
}
