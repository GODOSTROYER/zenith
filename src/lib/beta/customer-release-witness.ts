/** Internal, non-dispatchable intake evidence from a separately authorized operator store.
 * The identity-only UI/reporting view, a reviewed snapshot alone or a tenant request is not authority. */
import {z} from "zod";
import type {Sql} from "@/lib/controlplane/types";
import {digest} from "@/lib/controlplane/digest";
import {AWS_CONNECTION_REGIONS} from "@/lib/aws-bootstrap-input";
import type {AwsBetaScope,AwsBetaTarget} from "./aws-target";
const id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
const account=z.string().regex(/^\d{12}$/).refine(s=>s!=="000000000000");
const hash=z.string().length(64).regex(/^[a-f0-9]+$/);
const stamp=z.string().length(24).refine(s=>{const n=Date.parse(s);return Number.isFinite(n)&&new Date(n).toISOString()===s;});
const scopeSchema=z.strictObject({workspaceId:id,projectId:id,environmentId:id});
const raw=z.strictObject({target:z.strictObject({...scopeSchema.shape,kind:z.literal("customer-owned"),accountId:account,connectionId:id,
  region:z.enum(AWS_CONNECTION_REGIONS),bindingVersion:z.number().int().positive()}),controlAccount:account,managedAccount:account,
  profileVersion:z.number().int().positive(),productId:id,nativeStamp:hash,operatorReceipt:hash,checkedAt:stamp,validUntil:stamp});
export type CustomerReleaseWitness={target:Extract<AwsBetaTarget,{kind:"customer-owned"}>;digest:string;validUntil:string;dispatchEnabled:false};

export async function readCustomerReleaseWitness(tx:Pick<Sql,"query">,scope:AwsBetaScope):Promise<CustomerReleaseWitness|null>{
  const selected=scopeSchema.safeParse(scope);if(!selected.success)return null;
  const {workspaceId,projectId,environmentId}=selected.data;
  // Check first: a missing optional migration cannot put the caller's transaction into an aborted state.
  const installed=await tx.query<{installed:boolean}>(`select exists(select 1 from pg_catalog.pg_proc f join pg_catalog.pg_namespace n on f.pronamespace=n.oid
    where n.nspname='zenith_beta_customer' and f.proname='read_witness' and pg_catalog.oidvectortypes(f.proargtypes)='text, text, text'
      and pg_catalog.has_schema_privilege(n.oid,'USAGE') and pg_catalog.has_function_privilege(f.oid,'EXECUTE')) as installed`);
  if(installed.length!==1||installed[0].installed!==true)return null;
  const rows=await tx.query<{receipt:unknown}>("select zenith_beta_customer.read_witness($1,$2,$3) as receipt",[workspaceId,projectId,environmentId]);
  if(rows.length!==1)return null;
  return customerReleaseWitnessOf(scope,rows[0].receipt);
}

/** Same native frame validator for the current release record and the separate admin-only
 * pristine destination proposal. A candidate may NEVER be used at execution. */
export function customerReleaseWitnessOf(scope:AwsBetaScope,frame:unknown):CustomerReleaseWitness|null{
  const {workspaceId,projectId,environmentId}=scope;
  const parsed=raw.safeParse(frame);if(!parsed.success)return null;
  const {target,controlAccount,managedAccount,checkedAt,validUntil,...facts}=parsed.data;
  if(target.workspaceId!==workspaceId||target.projectId!==projectId||target.environmentId!==environmentId||
    new Set([target.accountId,controlAccount,managedAccount]).size!==3||Date.parse(validUntil)<=Math.max(Date.parse(checkedAt),Date.now()))return null;
  // Bind a particular role set, review, policy generation and deadline, not the volatile time of this read.
  return {target,digest:digest({v:"zenith.customer-release.v1",target,controlAccount,managedAccount,validUntil,...facts}),validUntil,dispatchEnabled:false};
}
