/** Operator-scoped native pilot. No provider access or automatic activation.
 * The attestation, workspace-set predicate and destination change share a tx.
 * Never use legacy global lock-based promotion on a verified shared install. */
import type {Sql} from '@/lib/controlplane/types';
export async function withIsolatedExecutionDestination<T>(db:Sql,workspaceId:string,write:boolean,fn:(tx:Sql)=>Promise<T>){
 const held={ok:false as const,code:'target_unavailable' as const,dispatchEnabled:false as const};
 if(process.env.ZENITH_BETA_FRESH_TARGET_SELECTION!=='isolated-bootstrap')return held;
 try{return await db.tx(async tx=>{
   const [r]=await tx.query<{ready:boolean}>('select public.zenith_isolated_destination_ready($1,$2) as ready',[workspaceId,write]);
   if(r?.ready!==true)return held;
   const v=await fn(tx);
   if(write){const [after]=await tx.query<{ready:boolean}>('select public.zenith_isolated_destination_ready($1,false) as ready',[workspaceId]);if(after?.ready!==true)throw Error('Unavailable assignment');}
   return v;
 });}catch{return held;}
}
