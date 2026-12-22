import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp} from '../app.mjs';
import {createSampler} from '../sample.mjs';

test('actual Express entry distinguishes process health and DB status; no method or query can choose a target',async()=>{
  let reads=0;
  const app=createApp(async()=>{reads++;return {status:200,body:{database:'matched',sample:1}};});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  try {
    assert.deepEqual(await (await fetch(base+'/healthz')).json(),{status:'ok'});assert.equal(reads,0);
    assert.equal((await fetch(base+'/db/sample',{method:'HEAD'})).status,405);
    assert.equal((await fetch(base+'/db/sample',{method:'POST'})).status,405);
    assert.equal((await fetch(base+'/db/sample?host=elsewhere')).status,400);assert.equal(reads,0);
    const r=await fetch(base+'/db/sample');assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
    assert.deepEqual(await r.json(),{database:'matched',sample:1});assert.equal(reads,1);
    assert.equal((await fetch(base+'/missing')).status,404);
  } finally {const closed=once(server,'close');server.close();server.closeAllConnections();await closed;}
});
test('actual Express returns 503 for an absent binding without attempting network',async()=>{
  const app=createApp(createSampler(undefined,()=>assert.fail('no connection expected')));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  try{const r=await fetch('http://127.0.0.1:'+server.address().port+'/db/sample');assert.equal(r.status,503);assert.deepEqual(await r.json(),{database:'unavailable'});}
  finally{const closed=once(server,'close');server.close();server.closeAllConnections();await closed;}
});
