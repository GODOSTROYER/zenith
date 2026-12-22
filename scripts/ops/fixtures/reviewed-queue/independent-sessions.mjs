/** Called ONLY by the fresh loopback PostgreSQL fixture and only with --with-queue. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

export async function checkLocalQueue({ db, clientA, clientB, fixture, invoke, req }) {
  await fixture();
  await db.unsafe("set zenith.local_queue_evaluator='explicit-opt-in'");
  await db.unsafe(await readFile(new URL("./evaluator.sql", import.meta.url), "utf8"));
  const parameters = req();
  const { workspaceId: w, projectId: p, environmentId: e, reviewedToken: t } = parameters;
  const { deploymentId: d, revisionId: r, outcome } = await invoke(db, parameters);
  assert.equal(outcome, "held");
  assert.notEqual((await clientA`select pg_backend_pid() as pid`)[0].pid, (await clientB`select pg_backend_pid() as pid`)[0].pid);
  assert.equal((await db`select zenith_queue_fixture.stage(${w},${p},${e},${d},${r},${t}) as id`)[0].id, null);
  await db`insert into zenith_queue_fixture.permits values(${w},${d},${r},${t})`;
  const stage = (s) => s`select zenith_queue_fixture.stage(${w},${p},${e},${d},${r},${t}) as id`;
  const [[{ id: op }], [{ id: replay }]] = await Promise.all([stage(clientA), stage(clientB)]);
  assert.match(op,/^[\da-f-]{36}$/); assert.equal(replay,op);
  console.log("PASS queue: concurrent submissions bind one stable operation to the exact held receipt.");

  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const claiming = clientA.begin(async tx => {
    await tx.unsafe("set local statement_timeout='5s'");
    const [claim] = await tx`select * from zenith_queue_fixture.claim(${w},'worker-a')`;
    assert.equal(claim.operation_id,op);
    entered.resolve(claim);
    await release.promise;
  });
  claiming.catch(entered.reject);
  let c;
  try {
    c = await entered.promise;
    const competing = await clientB.begin(async tx => {
      await tx.unsafe("set local lock_timeout='2s'; set local statement_timeout='3s'");
      return Array.from(await tx`select * from zenith_queue_fixture.claim(${w},'worker-b')`);
    });
    assert.deepEqual(competing,[]);
  } finally {
    release.resolve(); await claiming;
  }
  assert.equal((await clientB`select held_by from zenith_queue_fixture.capacity`)[0].held_by,op);
  console.log("PASS queue: while A held the uncommitted quota row, B completed with no claim; A committed one owner.");

  const start = (s, claim) => s`select zenith_queue_fixture.begin_handoff(${w},${op},${claim.fence},${claim.owner_id},${claim.attempt_id}) as ok`;
  const read = (s) => s`select zenith_queue_fixture.reconcile(${w},${op}) as state`;
  // Revoke the exact permit on A but hold the transaction open while B tries
  // to cross the handoff boundary. SKIP LOCKED must refuse during that window.
  const changing=Promise.withResolvers(), rollback=Promise.withResolvers();
  const mutate=clientA.begin(async tx=>{
    await tx`delete from zenith_queue_fixture.permits where deployment_id=${d}`;
    changing.resolve(); await rollback.promise; throw new Error("fixture-intentional-rollback");
  });
  mutate.catch(changing.reject);
  try {
    await changing.promise;
    await clientB.begin(async tx=>{
      await tx.unsafe("set local lock_timeout='2s'; set local statement_timeout='3s'");
      assert.equal((await start(tx,c))[0].ok,false);
    });
  } finally {
    rollback.resolve(); await assert.rejects(mutate,/fixture-intentional-rollback/);
  }
  console.log("PASS queue: uncommitted revocation blocked handoff, without waiting or releasing its slot.");
  assert.equal((await start(clientA,c))[0].ok,true);
  assert.equal((await start(clientB,c))[0].ok,false);
  assert.equal((await clientB`select zenith_queue_fixture.reap_unsent(${w},${op}) as ok`)[0].ok,false);
  assert.equal((await read(clientB))[0].state,"uncertain");
  assert.equal((await clientA`select count(*)::int as n from zenith_queue_fixture.claim(${w},'worker-b')`)[0].n,0);
  const run=randomUUID();
  for(const [phase,result,state] of [["start","accepted","running"],["finish","succeeded","succeeded"]]) {
    await clientA`insert into zenith_queue_fixture.events values(${w},${d},${r},${t},${op},${c.fence},${c.owner_id},${c.attempt_id},${run},${phase},${result})`;
    assert.equal((await read(clientB))[0].state,state);
  }
  assert.equal((await read(clientA))[0].state,"succeeded");
  assert.equal((await db`select held_by from zenith_queue_fixture.capacity`)[0].held_by,null);
  assert.equal((await db`select state from public.reviewed_deployment_outbox where deployment_id=${d}`)[0].state,"held");
  assert.equal((await db`select status from public.deployments where id=${d}`)[0].status,"planning");
  console.log("PASS queue: lost handoff acknowledgement did not retry; independently bound results released only the local slot. Product remained held.");
}
