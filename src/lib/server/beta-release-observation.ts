import { isPostgres } from "@/lib/db/store";
import { pgClient } from "@/lib/db/postgres-store";
import { readObservationSnapshot, type ReleaseTuple } from "@/lib/beta/release-evidence/contract";
import type { AppendRehearsal, AppendResult } from "@/lib/beta/release-evidence/rehearsal";
import type { Sql } from "@/lib/controlplane/types";
const outcomes=new Set<AppendResult>(["recorded","replayed","refused","stale","conflict","capped","unavailable"]);
/** Inject a *product* SQL connection for a local validation worker. No ambient connection;
 * never called from a user endpoint and the web service role has no EXECUTE grant. */
export function localRehearsalAppender(sql: Pick<Sql,"query">): AppendRehearsal {
  return async (w,n) => {
    try {
      const rows=await sql.query<{result:AppendResult}>("select public.zenith_append_release_rehearsal($1::text::jsonb,$2::text::jsonb) as result",[JSON.stringify(w),JSON.stringify(n)]);
      return rows.length===1&&outcomes.has(rows[0].result)?rows[0].result:"unavailable";
    }catch{return "unavailable";}
  };
}
export type ObservationReaderScope=ReleaseTuple&{principalId:string;role:"viewer"|"editor"|"admin"};
export async function readBetaReleaseObservation(s:ObservationReaderScope,signal:AbortSignal){
  if(!isPostgres())return null; // A legacy file-store run never acquires a hosted fixture identity.
  const res=await pgClient().rpc("zenith_read_release_observations",{p_request:s}).abortSignal(signal);
  if(res.error)throw Error("Release observations unavailable");
  if(res.data===null)return null;
  const checked=readObservationSnapshot(res.data,s);
  if(!checked)throw Error("Unexpected scope or evidence projection");
  return checked;
}
