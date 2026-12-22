/** Private DB read. Never use this independently current assignment as the immutable reviewed half or as deployment authority. */
import { z } from "zod";
import type { Sql } from "@/lib/controlplane/types";
import { digest } from "@/lib/controlplane/digest";
import { AWS_CONNECTION_REGIONS } from "@/lib/aws-bootstrap-input";
import type { AwsBetaScope, AwsBetaTarget } from "../aws-target";

const fixed = (pattern: RegExp) => z.string().max(192).refine(v => pattern.exec(v)?.[0] === v);
export const managedId = fixed(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
export const sha = fixed(/^[a-f0-9]{64}$/);
export const imageDigest = fixed(/^sha256:[a-f0-9]{64}$/);
export const scopeSchema = z.strictObject({ workspaceId: managedId, projectId: managedId, environmentId: managedId });
const account = fixed(/^\d{12}$/).refine(v => v !== "000000000000");
const operatorId = fixed(/^[a-z][a-z0-9-]{0,62}$/);
const securityGroup = fixed(/^sg-[a-f0-9]{17}$/);
const subnet = fixed(/^subnet-[a-f0-9]{17}$/);
export const positive = z.number().int().min(1).max(2147483647);
export const stamp = fixed(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/).refine(v => {
  const n = Date.parse(v);
  return Number.isFinite(n) && new Date(n).toISOString() === v;
});
const mirrorHost = fixed(/^(?=.{4,127}$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/);
const mirrorIpv4 = z.ipv4().refine(v => {
  const [a,b] = v.split(".").map(Number);
  return a===10 || (a===172 && b>=16 && b<=31) || (a===192 && b===168);
});
const operatorSchema = z.strictObject({
  controlPlaneAccountId: account, managedWorkloadAccountId: account, managedTargetId: operatorId,
  region: z.enum(AWS_CONNECTION_REGIONS), profileVersion: positive, builderPool: operatorId, builderImage: imageDigest, mirrorHost, mirrorIpv4,
}).refine(v => v.controlPlaneAccountId !== v.managedWorkloadAccountId);
const networkSchema = z.strictObject({
  vpcId: fixed(/^vpc-[a-f0-9]{17}$/), subnetA: subnet, subnetB: subnet, appSg: securityGroup,
  ingressSg: securityGroup, endpointSg: securityGroup, s3PrefixList: fixed(/^pl-(?:[a-f0-9]{8}|[a-f0-9]{17})$/),
  targetGroupId: fixed(/^[a-f0-9]{16}$/),
}).refine(v => v.subnetA !== v.subnetB && new Set([v.appSg, v.ingressSg, v.endpointSg]).size === 3);
const storedSchema = z.strictObject({
  scope: scopeSchema, operator: operatorSchema, bindingVersion: positive, network: networkSchema, checkedAt: stamp, validUntil: stamp,
});
export type StoredAssignment = z.infer<typeof storedSchema>;
export type ManagedTarget = Extract<AwsBetaTarget, { kind: "zenith-managed" }>;
export interface ManagedAssignmentWitness { target: ManagedTarget; digest: string; validUntil: string; dispatchEnabled: false }

/** A version change is not the only invalidation: the exact pool, network, owner and expiry are committed too. */
export function witnessOf(record: StoredAssignment): ManagedAssignmentWitness {
  const { scope, operator, network, bindingVersion, validUntil } = record;
  return {
    target: { ...scope, kind: "zenith-managed", accountId: operator.managedWorkloadAccountId, region: operator.region, managedTargetId: operator.managedTargetId, bindingVersion },
    digest: digest(["zenith.managed-aws.operator-assignment.v1", scope, operator, network, bindingVersion, validUntil]),
    validUntil, dispatchEnabled: false,
  };
}

export function checkedAssignment(raw: unknown, wanted: AwsBetaScope, now: number): StoredAssignment | null {
  const p = storedSchema.safeParse(raw);
  if (!p.success || !Number.isFinite(now)) return null;
  const r = p.data, observed = Date.parse(r.checkedAt), until = Date.parse(r.validUntil);
  if (r.scope.workspaceId !== wanted.workspaceId || r.scope.projectId !== wanted.projectId || r.scope.environmentId !== wanted.environmentId
      || observed > now || now - observed > 60_000 || until <= Math.max(observed, now)) return null;
  return r;
}

/** Exact placement digest stored by the colocated 0036 intake; intentionally distinct from the operator policy fingerprint. */
export function intakeTargetDigest(w:Pick<ManagedAssignmentWitness,"target"|"digest">):string {
  return digest({target:w.target,witness:w.digest});
}

export async function readPrivateManagedAssignment(sql: Pick<Sql, "query">, scope: AwsBetaScope): Promise<StoredAssignment | null> {
  if (!scopeSchema.safeParse(scope).success) return null;
  try {
    // Avoid invoking an absent function in a product transaction on an older schema.
    const installed = await sql.query<{ installed: boolean }>(
      `select exists(select 1 from pg_catalog.pg_proc f join pg_catalog.pg_namespace n on n.oid=f.pronamespace
        where n.nspname='zenith_beta_managed' and f.proname='read_assignment' and pg_catalog.oidvectortypes(f.proargtypes)='text, text, text'
        and pg_catalog.has_schema_privilege(n.oid,'USAGE') and pg_catalog.has_function_privilege(f.oid,'EXECUTE')) as installed`,
    );
    if (installed.length !== 1 || installed[0].installed !== true) return null;
    const rows = await sql.query<{ receipt: unknown }>(
      "select zenith_beta_managed.read_assignment($1,$2,$3) as receipt", [scope.workspaceId, scope.projectId, scope.environmentId],
    );
    return rows.length === 1 ? checkedAssignment(rows[0].receipt, scope, Date.now()) : null;
  } catch {
    // A database permission/read failure may abort the surrounding transaction: the caller must roll it back.
    return null;
  }
}

/** Call INSIDE the accepted intake's native transaction. Locks live to its end; this is a snapshot, not an IAM or capacity grant. */
export async function readStoredManagedAwsAssignment(sql: Pick<Sql, "query">, scope: AwsBetaScope): Promise<ManagedAssignmentWitness | null> {
  const row = await readPrivateManagedAssignment(sql, scope);
  return row ? witnessOf(row) : null;
}
