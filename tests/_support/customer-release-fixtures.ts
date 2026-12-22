/** Test fixture only. Requires a genuine local PGlite engine. Cannot target a PostgreSQL URL
 * or install authority on an arbitrary DB. An attested newly allocated loopback
 * test cluster is also accepted. Caller supplies the distinct product rows. */
import {PGlite} from "@electric-sql/pglite";
import type {PlatformDbHandle} from "@/lib/controlplane/db/executor";
import {isOpenedPlatformDbHandle} from "@/lib/controlplane/db/open";
import {ownedFixturePgEndpoint} from "../../scripts/ops/fixtures/beta-release-intake/temporary-postgres";
import type {AwsBetaScope} from "@/lib/beta/aws-target";

export type CustomerReviewFixture={
  scope:AwsBetaScope;productId:string;nativeId:string;region:string;accountId:string;
  controlAccount?:string;managedAccount?:string;mode?:"aws_assume_role"|"oidc_web_identity";
};
export async function seedSyntheticCustomerReview(db:PGlite|PlatformDbHandle,input:CustomerReviewFixture):Promise<void>{
  const direct=db instanceof PGlite;
  if(process.env.NODE_ENV!=="test"||(!direct&&!isOpenedPlatformDbHandle(db,"pglite")&&!ownedFixturePgEndpoint(db)))throw new Error("A test-owned local engine is required.");
  const sql=async(s:string,args:unknown[]=[])=>{if(direct)return(await (db as PGlite).query(s,args)).rows;return (db as PlatformDbHandle).query(s,args);};
  const {scope,productId,nativeId,region,accountId}=input;
  const control=input.controlAccount??"111111111111",managed=input.managedAccount??"222222222222",mode=input.mode??"aws_assume_role";
  const arn=(name:string)=>"arn:aws:iam::"+accountId+":role/Fixture"+name;
  const config={provider:"aws",mode,accountId,region,observeRoleArn:arn("Observer"),deployRoleArn:arn("Deployer"),codeBuildRoleArn:arn("Builder"),
    secretWriterRoleArn:arn("Writer"),...(mode==="aws_assume_role"?{externalId:"fixture-customer-identity"}:{})};
  await sql(`insert into platform.provider_connections(id,workspace_id,legacy_connection_id,provider,mode,config,status,verified_at,created_by)
    values($1,$2,$3,'aws',$4,$5::text::jsonb,'verified',clock_timestamp()-interval '1 minute','synthetic-local-reviewer')
    on conflict (id) do nothing`,[nativeId,scope.workspaceId,productId,mode,JSON.stringify(config)]);
  const native=await sql(`select id from platform.provider_connections where id=$1 and workspace_id=$2 and legacy_connection_id=$3
      and mode=$4 and config=$5::text::jsonb and revoked_at is null and status='verified' and verified_at is not null`,[nativeId,scope.workspaceId,productId,mode,JSON.stringify(config)]);
  if(native.length!==1)throw new Error("Fixture native record conflicts with an existing record.");
  await sql(`insert into zenith_beta_customer.profile(singleton,version,status,control_account,managed_account,region,valid_from,valid_until)
    values(true,1,'active',$1,$2,$3,now()-interval '1 hour',now()+interval '1 hour') on conflict do nothing`,[control,managed,region]);
  const profile=await sql("select version from zenith_beta_customer.profile where singleton and version=1 and status='active' and control_account=$1 and managed_account=$2 and region=$3",[control,managed,region]);
  if(profile.length!==1)throw new Error("Fixture profile conflicts with an existing profile.");
  await sql(`insert into zenith_beta_customer.assignment(workspace_id,project_id,environment_id,version,profile_version,status,product_id,platform_id,
    account_id,native_stamp,operator_receipt_sha256,valid_from,valid_until)
    select $1,$2,$3,1,1,'active',$4,$5,$6,zenith_beta_customer.native_stamp($1,$4,$5,verified_at,config),
      repeat('a',64),now()-interval '1 hour',now()+interval '1 hour' from platform.provider_connections where workspace_id=$1 and id=$5`,
    [scope.workspaceId,scope.projectId,scope.environmentId,productId,nativeId,accountId]);
}
