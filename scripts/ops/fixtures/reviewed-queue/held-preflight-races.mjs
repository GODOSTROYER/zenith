// Called exclusively by the native runner after it verifies its newly initialized,
// marked loopback cluster. No live endpoint, provider SDK or URL is accepted.
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

export async function checkHeldPreflightRaces({db,clientA,clientB,fixture,invoke,req}) {
  await fixture();
  const h=await invoke(db,req());
  assert.equal(h.outcome,"held");
  const scope={workspaceId:"fixture-w",workerId:"independent:a"};
  const validate=async(s,action,input)=>(await s`select public.zenith_held_manifest_preflight(${action},${s.json(input)}::jsonb) as result`)[0].result;
  const cancel=async(s)=>(await s`select public.zenith_cancel_reviewed_hold(${s.json({
    workspaceId:"fixture-w",projectId:"fixture-p",environmentId:"fixture-env",actorId:"fixture-actor",
    deploymentId:h.deploymentId,revisionId:h.revisionId
  })}::jsonb) as result`)[0].result;
  let claim;
  await clientA.begin(async a=>{
    claim=await validate(a,"claim",scope);
    assert.equal(claim.outcome,"claimed");
    const competing=await clientB.begin(async b=>{
      await b.unsafe("set local lock_timeout='1s'; set local statement_timeout='2s'");
      return validate(b,"claim",{...scope,workerId:"independent:b"});
    });
    assert.deepEqual(competing,{outcome:"idle"});
  });
  console.log("PASS preflight: concurrent independent claim skipped the locked receipt; only one fence.");

  const entered=Promise.withResolvers(), release=Promise.withResolvers();
  const first=clientA.begin(async a=>{
    const cancelled=await cancel(a);
    assert.equal(cancelled.outcome,"cancelled");
    entered.resolve((await a`select pg_backend_pid() as pid`)[0].pid);
    await release.promise;
  });
  first.catch(entered.reject);
  const pid=await entered.promise;
  const late=validate(clientB,"finish",{...scope,attempt:claim.attempt,deploymentId:h.deploymentId});
  void late.catch(()=>undefined);
  try {
    let observed=false;
    for(let i=0;i<120;i++) {
      const row=(await db`select pg_blocking_pids(pid) as blockers from pg_stat_activity
        where application_name='reviewed-fixture-b' and state='active'`)[0];
      if(row?.blockers?.includes(pid)) { observed=true; break; }
      await wait(25);
    }
    assert.equal(observed,true,"Observed real worker completion waiting for cancellation commit.");
  } finally { release.resolve(); }
  await first;
  assert.deepEqual(await late,{outcome:"not_owned"});
  assert.deepEqual((await db`select state from public.reviewed_deployment_outbox`)[0],{state:"cancelled"});
  assert.deepEqual((await db`select state from public.held_manifest_preflights`)[0],{state:"cancelled"});
  assert.deepEqual((await db`select active_deployment_id as writer,deployed_revision_id as serving from public.environments`)[0],{writer:null,serving:null});
  console.log("PASS preflight: late completion blocked behind cancellation, then refused. No writer or serving revision changed.");
}
