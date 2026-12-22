import type {Sql} from "@/lib/controlplane/types";
/** A non-authorizing prerequisite shared by both actual release paths. No identities are returned;
 * do not call outside the same transaction that next reads the selected current assignment. */
export async function confirmAwsCustodyParity(tx:Pick<Sql,"query">,mode:"customer-owned"|"zenith-managed"):Promise<boolean>{
  if(mode!=="customer-owned"&&mode!=="zenith-managed")return false;
  const installed=await tx.query<{ok:boolean}>(`select exists(select 1 from pg_catalog.pg_proc f join pg_catalog.pg_namespace n on f.pronamespace=n.oid
    where n.nspname='zenith_beta_customer' and f.proname='custody_parity' and pg_catalog.oidvectortypes(f.proargtypes)='text'
      and pg_catalog.has_schema_privilege(n.oid,'USAGE') and pg_catalog.has_function_privilege(f.oid,'EXECUTE')) as ok`);
  if(installed.length!==1||installed[0].ok!==true)return false;
  const r=await tx.query<{ok:boolean}>("select zenith_beta_customer.custody_parity($1) as ok",[mode]);
  return r.length===1&&r[0].ok===true;
}
