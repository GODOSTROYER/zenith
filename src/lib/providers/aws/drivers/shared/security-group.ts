/**
 * Security-group ownership contract (AWS network / compute / data drivers).
 *
 * DECISION: every node that lives in a VPC and can be the source or target of a
 * firewall rule owns exactly ONE `aws_security_group`, defined by THAT NODE'S
 * OWN driver, through {@link addSecurityGroup} / {@link withSecurityGroup}.
 * The `aws:security_group_rule` (firewall) driver only adds RULES to those
 * groups. Why not let the firewall driver own the groups: each firewall node
 * compiles alone, several firewall nodes target one workload, and the workspace
 * assembler rejects two fragments defining one tofu address — there is no
 * single firewall node that could safely own "the" group of a target. Why not
 * the network driver: it cannot enumerate the graph.
 *
 * What a driver in SECURITY_GROUP_KINDS must do in `compile`:
 *
 *     const b = new FragmentBuilder(node.address);
 *     … define the primary resource first …
 *     addSecurityGroup(b, node, ctx);                    // or withSecurityGroup(fragment, node, ctx)
 *     … and attach it: security_groups = [securityGroupExpr(ctx, node.address)]
 *
 * The group is published under the ref attribute `security_group_id`
 * (REF.securityGroupId), so the node's own resource AND every firewall rule use
 * `ctx.ref(node.address, "security_group_id")`. The group is created with NO
 * inline rules (`aws_vpc_security_group_*_rule` resources are the only rules,
 * so nothing drifts against inline blocks) and with no egress except the
 * baseline below. AWS creates a VPC security group with an allow-all egress
 * rule; the provider removes it on create when no `egress` is configured.
 *
 *   load_balancer, postgres, mysql, redis
 *       no baseline egress. The load balancer's egress to its targets is added
 *       by the firewall rule for each (LB → workload); datastores never initiate.
 *   container_service, scheduled_job, compute_instance, kubernetes_cluster / native EKS
 *       (EKS asks for it in its own driver and adds rules between its own members)
 *       tcp/443 to PUBLIC addresses only (ECR, CloudWatch, Secrets Manager, STS
 *       and other AWS APIs through NAT, plus outbound HTTPS). A security group
 *       has no deny rule, so this is the internet minus the private, shared and
 *       link-local ranges, one rule per block of {@link PUBLIC_HTTPS_RANGES}.
 *       Datastores and other workloads of the SAME environment are reached
 *       through the firewall driver's group-to-group rules, never by address, so
 *       a VPC peering or transit route a customer adds later (including one to
 *       another environment) opens nothing by itself.
 *
 * What a security group cannot do: AWS does not filter link-local traffic
 * (instance metadata, the ECS task endpoints, the VPC resolver) with security
 * groups. The metadata range is left out of the allowed blocks anyway; what
 * protects it is that Fargate offers no instance metadata, and that instances
 * require IMDSv2 with a hop limit of 1. DNS through the VPC resolver stays open.
 *
 * Group names are `<namePrefix>-<kind>-<name>` (≤ 255, cloudName rules) and
 * descriptions are constant per address (a description change forces
 * replacement). The group is tagged with `ctx.tags` + `zenith:resource` = the
 * OWNING node's address, which is how the firewall driver's `observe` finds it.
 */
import type { CompileContext } from "@/lib/drivers/types";
import type { PortableKind, ResourceNode } from "@/lib/resources/types";
import { DriverCompileError } from "./errors";
import { FragmentBuilder } from "./fragment";
import { addressSlug, cloudName, tfLabel, tfLiteral } from "./names";
import { REF, refExpr } from "./refs";
import { resourceTags } from "./tags";
import { networkAddressOf } from "./topology";
import type { TofuFragment } from "@/lib/drivers/types";

export const SECURITY_GROUP_KINDS: readonly PortableKind[] = ["load_balancer", "container_service", "scheduled_job", "compute_instance", "postgres", "mysql", "redis", "kubernetes_cluster"];

export type SecurityGroupEgress = "none" | "https_public";

/** Destinations a workload may never reach by address: RFC 1918, carrier-grade NAT and link-local (metadata). */
export const PRIVATE_EGRESS_RANGES: readonly string[] = ["10.0.0.0/8", "100.64.0.0/10", "169.254.0.0/16", "172.16.0.0/12", "192.168.0.0/16"];

/** Multicast and reserved space: not private, never routable, so not worth a rule. */
const UNROUTABLE_RANGES: readonly string[] = ["224.0.0.0/3"];

const toInt = (ip: string): number => ip.split(".").reduce((n, octet) => n * 256 + Number(octet), 0);
const toIp = (n: number): string => [24, 16, 8, 0].map((shift) => Math.floor(n / 2 ** shift) % 256).join(".");

/** The smallest list of IPv4 blocks that covers everything outside `excluded`, in address order. */
export function complementRanges(excluded: readonly string[]): string[] {
  const holes = excluded.map((cidr) => { const [ip, bits] = cidr.split("/"); const start = toInt(ip); return [start, start + 2 ** (32 - Number(bits))] as const; });
  const out: string[] = [];
  const walk = (start: number, bits: number): void => {
    const end = start + 2 ** (32 - bits);
    if (holes.some(([a, b]) => a <= start && end <= b)) return;
    if (!holes.some(([a, b]) => a < end && start < b)) { out.push(`${toIp(start)}/${bits}`); return; }
    walk(start, bits + 1);
    walk(start + 2 ** (31 - bits), bits + 1);
  };
  walk(0, 0);
  return out;
}

/**
 * Every public IPv4 address, as blocks. AWS allows 60 outbound rules per security group by default; this leaves
 * room for the group-to-group rules the firewall driver adds.
 */
export const PUBLIC_HTTPS_RANGES: readonly string[] = complementRanges([...PRIVATE_EGRESS_RANGES, ...UNROUTABLE_RANGES]);

export const isSecurityGroupKind = (kind: string): boolean => (SECURITY_GROUP_KINDS as readonly string[]).includes(kind);

/** Native escape-hatch nodes may own a group only for the exact EKS type. */
export const isSecurityGroupNode = (node: Pick<ResourceNode, "kind" | "nativeType">): boolean =>
  isSecurityGroupKind(node.kind) || (node.kind === "provider_native" && node.nativeType === "aws:eks_cluster");

/** The baseline egress for a node kind (see the module comment). */
export function defaultSecurityGroupEgress(kind: string): SecurityGroupEgress {
  return kind === "container_service" || kind === "scheduled_job" || kind === "compute_instance" ? "https_public" : "none";
}

/** The tofu label of the node's `aws_security_group`. */
export const securityGroupLabel = (address: string): string => `${tfLabel(address)}_sg`;

/** The cloud-side group name for a node. */
export const securityGroupName = (ctx: Pick<CompileContext, "namePrefix">, address: string): string => cloudName(ctx.namePrefix, addressSlug(address), 255);

/** A `${…}` expression for the security group id of the node at `address` (owned by that node's driver). */
export const securityGroupExpr = (ctx: Pick<CompileContext, "ref">, address: string): string => refExpr(ctx.ref(address, REF.securityGroupId));

/**
 * Add the node's security group (and baseline egress rule) to `b`. Returns the
 * group's tofu address (`aws_security_group.service_web_sg`). Refuses nodes
 * Zenith does not manage, nodes of another provider and kinds that cannot own a group.
 */
export function addSecurityGroup(b: FragmentBuilder, node: ResourceNode, ctx: CompileContext, opts: { egress?: SecurityGroupEgress } = {}): string {
  if (node.provider !== "aws") throw new DriverCompileError("unsupported", node.address, `an AWS security group cannot be created for a ${node.provider} node.`);
  if (node.ownership !== "managed") throw new DriverCompileError("policy_refused", node.address, `Zenith does not create security groups for ${node.ownership} nodes.`);
  if (!isSecurityGroupNode(node)) throw new DriverCompileError("unsupported", node.address, `kind ${node.kind} does not own a security group.`);

  const label = securityGroupLabel(node.address);
  const name = securityGroupName(ctx, node.address);
  const vpc = refExpr(ctx.ref(networkAddressOf(node, ctx), REF.id));
  const tags = resourceTags(ctx.tags, node.address, name);
  const address = b.resource("aws_security_group", label, {
    name,
    description: tfLiteral(`Zenith managed security group for ${node.address}`).slice(0, 255),
    vpc_id: vpc,
    tags,
  });
  const egress = opts.egress ?? defaultSecurityGroupEgress(node.kind);
  if (egress === "https_public") {
    const rule = (cidr: string) => ({
      security_group_id: `\${aws_security_group.${label}.id}`,
      ip_protocol: "tcp",
      from_port: 443,
      to_port: 443,
      cidr_ipv4: cidr,
      description: "HTTPS to public addresses through NAT; private ranges are not allowed",
      tags: resourceTags(ctx.tags, node.address),
    });
    const [last, ...others] = [...PUBLIC_HTTPS_RANGES].reverse();
    const rest = others.reverse().map((cidr) => b.resource("aws_vpc_security_group_egress_rule", `${label}_https_${cidr.replace(/[./]/g, "_")}`, rule(cidr)));
    // Drivers wait for `<label>_https` before starting a task, so it is created after every other block.
    b.resource("aws_vpc_security_group_egress_rule", `${label}_https`, { ...rule(last), depends_on: rest });
  }
  b.expose(REF.securityGroupId, `aws_security_group.${label}.id`);
  return address;
}

/** `addSecurityGroup` onto a finished fragment; returns a new fragment, the input is not modified. */
export function withSecurityGroup(fragment: TofuFragment, node: ResourceNode, ctx: CompileContext, opts: { egress?: SecurityGroupEgress } = {}): TofuFragment {
  const b = FragmentBuilder.from(node.address, fragment);
  addSecurityGroup(b, node, ctx, opts);
  return b.build();
}
