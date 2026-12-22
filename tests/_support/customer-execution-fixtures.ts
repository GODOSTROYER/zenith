/** Synthetic ONLY. A string DSN, a look-alike handle and arbitrary postgres are never accepted. */
import {generateKeyPairSync} from "node:crypto";
import {observerRoles,type ObserverRole} from "@/lib/beta/customer-execution/attestation";
import { PGlite } from "@electric-sql/pglite";
import {isOpenedPlatformDbHandle} from "@/lib/controlplane/db/open";
import type {PlatformDbHandle} from "@/lib/controlplane/db/executor";
import {ownedFixturePgEndpoint} from "../../scripts/ops/fixtures/beta-release-intake/temporary-postgres";
import {readCustomerReleaseWitness,customerReleaseWitnessOf} from "@/lib/beta/customer-release-witness";
import {digest} from "@/lib/controlplane/digest";
import type {AwsBetaScope} from "@/lib/beta/aws-target";

let signers: Record<ObserverRole,ReturnType<typeof gen>> | undefined;
const gen=()=>generateKeyPairSync("ed25519");
export function syntheticCustomerObservers(){ if(process.env.NODE_ENV!=="test")throw Error("Local tests only");
 return signers??=Object.fromEntries(observerRoles.map(role=>[role,gen()])) as NonNullable<typeof signers>;}
export function syntheticCustomerExecutionProfile(account:string,region:string,connectionId:string,service="web"){
 const r=(name:string,id:number)=>({arn:`arn:aws:iam::${account}:role/Fixture${name}`,roleId:"AROA"+String(id).padStart(17,"0")});
 return {accountId:account,region,connectionId,observe:r("Observer",1),deploy:r("Deployer",2),bootstrapBuilder:r("Builder",3),
  secretWriter:r("Writer",4),isolatedBuilder:r("IsolatedBuilder",5),publisher:r("Publisher",6),taskExecution:r("Execution",7),task:r("Task",8),
  builderProfile:"customer.aws.nitro-rootless.v1",builderPolicyDigest:"4".repeat(64),isolation:{hostImage:"1".repeat(64),kernel:"2".repeat(64),rootfs:"3".repeat(64),buildkit:"4".repeat(64),mirrorPolicy:"5".repeat(64),maxSeconds:300,maxVcpu:1,memoryMiB:1024},sourceBucket:"zenith-fixture-source",repositoryName:"zenith/fixture",
  cluster:"zenith-fixture",service,taskFamily:"zenith-fixture-web",containerName:"web",hostname:"web.beta.fixture.invalid",
  targetGroupArn:`arn:aws:elasticloadbalancing:${region}:${account}:targetgroup/fixture/0123456789abcdef`,vpc:"vpc-0123456789abcdef0",subnets:["subnet-0123456789abcdef0","subnet-0123456789abcdef1"],
  securityGroup:"sg-0123456789abcdef0",cpu:256,memory:512,port:8080,permissionReviewDigest:"5".repeat(64),networkReviewDigest:"6".repeat(64),egressSetDigest:digest(["customer-runtime.egress.v1",[]]),qualificationDigest:"7".repeat(64),validatorImage:'sha256:'+'b'.repeat(64),runtimeBases:[],brokerHost:"customer-broker.fixture.invalid",brokerSpki:"8".repeat(64),observers:Object.fromEntries(Object.entries(syntheticCustomerObservers()).map(([k,v])=>[k,v.publicKey.export({format:"der",type:"spki"}).toString("base64")]))};
}
export async function seedSyntheticCustomerExecutionPolicy(db:PGlite|PlatformDbHandle,scope:AwsBetaScope,proposedProductId?:string){
 const direct=db instanceof PGlite;
 if(process.env.NODE_ENV!=="test"||(!direct&&!isOpenedPlatformDbHandle(db,"pglite")&&!ownedFixturePgEndpoint(db)))throw Error("Test-owned local database required.");
 const sql={query:async <T>(s:string,args:readonly unknown[]=[])=>direct?(await db.query<T>(s,[...args])).rows:(db as PlatformDbHandle).query<T>(s,args)};
 const c=proposedProductId?await sql.query<{v:unknown}>('select zenith_beta_customer.propose_bound_witness($1,$2,$3,$4) v',[scope.workspaceId,scope.projectId,scope.environmentId,proposedProductId]):null;
 const w=c?customerReleaseWitnessOf(scope,c[0]?.v):await readCustomerReleaseWitness(sql,scope);if(!w)throw Error("Synthetic bound 0040 customer profile required first.");
 const [pr]=await sql.query<{control_account:string}>("select control_account from zenith_beta_customer.profile where singleton and status='active'");if(!pr||!/^\d{12}$/.test(pr.control_account))throw Error("Fixture needs separately stored control identity");
 const t=w.target,p={...syntheticCustomerExecutionProfile(t.accountId,t.region,t.connectionId),control:{arn:'arn:aws:iam::'+pr.control_account+':role/FixtureCustomerFederation',roleId:'AROA00000000000000009'}};
 const q=await sql.query(`insert into zenith_beta_customer.execution_policy(workspace_id,project_id,environment_id,generation,status,custody_digest,policy,valid_from,valid_until)
 values($1,$2,$3,1,'active',$4,$5::text::jsonb,now()-interval '1 minute',now()+interval '20 minutes') returning generation`,[scope.workspaceId,scope.projectId,scope.environmentId,digest({target:t,witness:w.digest}),JSON.stringify(p)]);
 if(q.length!==1)throw Error("Could not seed the synthetic customer execution profile.");return p;
}
