import type {Sql} from "@/lib/controlplane/types";
export type AwsVerificationMirror={id:string;region:string;version:number};
/** Only a current, uniquely bound, unrevoked product mirror can be used by an AWS verification.
 * All columns are compared in PostgreSQL, so the caller's copy of an account is never sufficient. */
export async function matchesAwsVerificationMirror(sql:Pick<Sql,"query">,workspaceId:string,nativeId:string,mirror:Readonly<AwsVerificationMirror>,locked=false){
  if(!Number.isSafeInteger(mirror.version)||mirror.version<1)return false;
  const r=await sql.query<{id:string}>(`select c.id from public.connections c
    where c.workspace_id=$1 and c.id=$2 and c.provider='aws' and c.version=$3 and c.data->>'region'=$4
      and c.data->>'platformConnectionId'=$5 and c.data->>'revokedAt' is null
      and not exists(select 1 from public.connections sibling where sibling.workspace_id=c.workspace_id
        and sibling.id<>c.id and sibling.data->>'platformConnectionId'=$5)
      ${locked?"for share of c":""}`,[workspaceId,mirror.id,mirror.version,mirror.region,nativeId]);
  return r.length===1&&r[0].id===mirror.id;
}
