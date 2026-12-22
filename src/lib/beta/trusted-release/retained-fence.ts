import type {Sql} from "@/lib/controlplane/types";
type Pair={current:string;previous:string;fingerprint:string};
type Fence=Pair&{generation:string;startedAt:string};
export async function beginRetainedRead(tx:Sql,q:Pair):Promise<Fence>{
 const [f]=await tx.query<{generation:string;started_at:string}>(`insert into zenith_execution.retained_read_fences(current_operation,previous_operation,fingerprint,generation,state,started_at)
 values($1,$2,$3,1,'reading',clock_timestamp()) on conflict(current_operation,previous_operation,fingerprint) do update set
 generation=zenith_execution.retained_read_fences.generation+1,state='reading',started_at=clock_timestamp() returning generation::text,started_at::text`,[q.current,q.previous,q.fingerprint]);
 if(!f)throw Error("Could not reserve retained read");return {...q,generation:f.generation,startedAt:f.started_at};
}
// Call in the *same transaction* as the append-only positive/withdrawal.
export async function settleRetainedRead(tx:Sql,f:Fence,state:"verified"|"withdrawn"){
 return (await tx.query(`update zenith_execution.retained_read_fences set state=$5
 where (current_operation,previous_operation,fingerprint,generation,state)=($1,$2,$3,$4::bigint,'reading') returning 1`,[f.current,f.previous,f.fingerprint,f.generation,state])).length===1;
}
