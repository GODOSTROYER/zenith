/** Synthetic data, DB-owner tests ONLY. Production does not install or seed this. Pass an existing local SQL fixture. */
import type { Sql } from "@/lib/controlplane/types";
import { digest } from "@/lib/controlplane/digest";
import type { AwsBetaScope } from "@/lib/beta/aws-target";
import { intakeTargetDigest, readPrivateManagedAssignment, witnessOf } from "@/lib/beta/managed-aws/authority";
import { managedBuildPlan, tenantNamespace, type ReleaseKey, type SourceSnapshot } from "@/lib/beta/managed-aws/plan";
import type { ManagedAwsReaders } from "@/lib/beta/managed-aws/workload";

export const MANAGED_FIXTURE_SCOPE = { workspaceId: "fixture-w", projectId: "fixture-p", environmentId: "fixture-e" };
export async function seedManagedAssignmentFixture(sql: Pick<Sql, "query">, scope: AwsBetaScope = MANAGED_FIXTURE_SCOPE) {
  const suffix = digest(["test-only-network", scope]);
  await sql.query(`insert into zenith_beta_managed.profile
    (singleton,version,status,control_account,workload_account,region,target_id,builder_pool,builder_image,mirror_host,mirror_ipv4,workload_vpc,shared_ingress_sg,shared_endpoint_sg,s3_prefix_list,valid_from,valid_until)
    values(true,1,'active','111111111111','222222222222','ap-south-1','internal-beta','test-pool',$1,'mirror.test.invalid','10.10.0.10','vpc-aaaaaaaaaaaaaaaaa','sg-ddddddddddddddddd','sg-eeeeeeeeeeeeeeeee','pl-12345678',clock_timestamp()-interval '1 minute',clock_timestamp()+interval '2 hours')
    on conflict (singleton) do nothing`, ["sha256:" + "e".repeat(64)]);
  await sql.query(`insert into zenith_beta_managed.assignment
    (workspace_id,project_id,environment_id,version,profile_version,status,vpc_id,subnet_a,subnet_b,app_sg,ingress_sg,endpoint_sg,s3_prefix_list,target_group_id,valid_from,valid_until)
    values($1,$2,$3,1,1,'active','vpc-aaaaaaaaaaaaaaaaa','subnet-bbbbbbbbbbbbbbbbb','subnet-ccccccccccccccccc',$4,'sg-ddddddddddddddddd','sg-eeeeeeeeeeeeeeeee','pl-12345678',$5,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 hour')`,
    [scope.workspaceId,scope.projectId,scope.environmentId,"sg-" + suffix.slice(0,17),suffix.slice(-16)]);
}

export async function managedWorkloadFixture(sql: Pick<Sql,"query">, scope = MANAGED_FIXTURE_SCOPE) {
  const key: ReleaseKey = { ...scope, deploymentId:"release-7",revisionId:"revision-4" };
  const a = await readPrivateManagedAssignment(sql, scope);
  if (!a) throw new Error("Synthetic managed authority must be seeded first");
  const w = witnessOf(a), now = Date.now(), at = new Date(now).toISOString(), until = new Date(now+120000).toISOString();
  const source: SourceSnapshot = { repositoryId:"101",grantId:"installed-fixture",grantVersion:3,commitSha:"b".repeat(40),root:"web",
    dockerfile:"web/Dockerfile",contextDigest:"c".repeat(64),archiveDigest:"d".repeat(64) };
  const version = "00000000-0000-4000-8000-000000000007";
  const requested = { key:"DATABASE_URL",slot:"external-db",version }, reviewDigest = "1".repeat(64), image = "sha256:"+"f".repeat(64);
  const build = managedBuildPlan(a,key,source,w.digest,reviewDigest);
  const review = { ...key, mode:"fully_managed", origin:"operator-managed-aws", target:w.target, targetDigest:intakeTargetDigest(w),reviewDigest,source,port:8080,secrets:[requested] };
  const sourceRecord={ ...key,source,observedAt:at,validUntil:until };
  const capacity={ ...key,mode:"zenith-managed",state:"leased",reviewDigest,targetDigest:intakeTargetDigest(w),leaseGeneration:3,
    validUntil:until,reserved:{buildSlots:1,runtimeTasks:2,upperCostMilliUsd:1500} };
  const pub = { ...key,job:build.job,policyDigest:w.digest,reviewDigest,publisherRole:build.publish.role,sourceDigest:source.archiveDigest,
    contextDigest:source.contextDigest,sourceCommit:source.commitSha,imageRepository:build.publish.repositoryUri,imageDigest:image,leaseGeneration:3,readAt:at,validUntil:until };
  const grants = { ...key,readAt:at,validUntil:until,secrets:[{...requested,arn:`arn:aws:secretsmanager:ap-south-1:222222222222:secret:zenith-beta/${tenantNamespace(a)}/external-db-x1Y2z3`}] };
  const readers: ManagedAwsReaders = {
    readOperatorAssignment: s => readPrivateManagedAssignment(sql,s), readPersistedReview:async()=>review,readCurrentSource:async()=>sourceRecord,
    readCapacityReservation:async()=>capacity,readPublishedArtifact:async()=>pub,readGrantedSecretVersions:async()=>grants,
    readIndependentObservation:async()=>null,
  };
  return { key,readers,a,w,now,at,until,source,sourceRecord,review,capacity,pub,grants,build };
}
