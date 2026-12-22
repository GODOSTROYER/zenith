import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {connectionSettings, createSampler} from '../sample.mjs';
const secret = randomBytes(18).toString('hex');
const host='db.example.invalid', role='sample_reader', db='sample_database';
const uri = `postgresql://${role}:${secret}@${host}:5432/${db}?sslmode=verify-full`;
const ok = {database_matches: true, role_matches: true, read_only: true, ordinary_role: true, sample: 1};

test('only one explicit, verified-TLS direct target can be selected', () => {
  assert.equal(connectionSettings(uri)?.host, host);
  for (const value of [undefined, '', uri.replace('5432','6543'), uri.replace(host,'127.0.0.1'),uri.replace(host,'127.1'),
    uri.replace(host,'10.0.0.8,10.0.0.9'), uri.replace(role+':',':'), uri.replace(secret,''),
    uri.replace('verify-full','require'), uri + '&options=ignored', uri+'#x',uri.replace('/'+db,'/%2Fvar'),uri.replace('/'+db,'/one/../two'),uri.replace('postgresql','https')])
    assert.equal(connectionSettings(value),undefined);
});
test('missing or invalid config does not construct a connection', async () => {
  let calls=0;
  assert.equal((await createSampler(undefined,()=>{calls++;})()).status,503);
  assert.equal(calls,0);
});
test('fixed parameterized read-only SQL maps only matched booleans and constant; closes pool', async () => {
  let seen, closes=0, passed, ms=0;
  const run=createSampler(uri, opts=>{
    passed=opts; return {begin:async(mode,fn)=>{assert.equal(mode,'read only');return fn((parts,...params)=>{seen={sql:parts.join('?'),params};return [ok];});},
      end:async()=>{closes++;}};},()=>ms);
  const r=await run();
  assert.deepEqual(r,{status:200,body:{database:'matched',sample:1}}); assert.deepEqual(seen.params,[db,role,role]);
  assert.match(seen.sql,/^select pg_catalog.current_database\(\)/);assert.doesNotMatch(seen.sql,/\b(?:insert|delete|update|create|alter|drop)\b/i);
  assert.equal(passed.ssl.rejectUnauthorized,true);assert.equal(passed.ssl.servername,host);
  assert.equal(passed.fetch_types,false);assert.equal(passed.max,1);assert.equal(closes,1);
  assert.equal((await run()).status,429);ms+=2100;assert.equal((await run()).status,200);
});
test('already-running, mismatch, privileged role, unknown shape and raw driver failure never become success or leak detail',async()=>{
  let complete;const blocked= new Promise(r=>{complete=r;});
  const run=createSampler(uri,()=>({begin:()=>blocked,end:async()=>{}}));
  const first=run();assert.equal((await run()).status,429);complete(false);assert.equal((await first).status,503);
  for (const rows of [[{...ok,role_matches:false}],[{...ok,ordinary_role:false}],[{...ok,read_only:false}],[{...ok,sample:0}],[],[ok,ok]]) {
    const r=await createSampler(uri,()=>({begin:(_mode,fn)=>fn(()=>rows),end:async()=>{}}))();
    assert.deepEqual(r,{status:503,body:{database:'unavailable'}});
  }
  const r=await createSampler(uri,()=>{throw Error(uri);})();
  assert.deepEqual(r.body,{database:'unavailable'});
});

test('ambient PG settings cannot alter or expand the query profile',async()=>{
  const key=['PG','TARGETSESSIONATTRS'].join('');const previous=process.env[key];let calls=0;
  try {process.env[key]='read-write';const r=await createSampler(uri,()=>{calls++;})();assert.equal(r.status,503);assert.equal(calls,0);}
  finally {if (previous===undefined) delete process.env[key];else process.env[key]=previous;}
});

test('fixture locks both real packages and every transitive tarball to registry integrity; runtime only copies its own source',async()=>{
  const {readFile}=await import('node:fs/promises');
  const get=name=>readFile(new URL('../'+name,import.meta.url),'utf8');
  const p=JSON.parse(await get('package.json')), lock=JSON.parse(await get('package-lock.json'));
  assert.deepEqual(p.dependencies,{express:'5.3.0',postgres:'3.4.7'});
  assert.deepEqual(p.dependencies,lock.packages[''].dependencies);
  for(const [path,entry] of Object.entries(lock.packages)) {
    if (!path) continue;
    assert.match(entry.integrity,/^sha512-[a-zA-Z0-9+/]+=*$/);assert.equal(new URL(entry.resolved).origin,'https://registry.npmjs.org');
    assert.ok(!entry.hasInstallScript && !entry.link);
  }
  const df=await get('Dockerfile');const from=df.match(/^FROM .+$/gm)??[];
  assert.equal(from.length,2);for(const line of from)assert.match(line,/node:22-alpine@sha256:[a-f0-9]{64}(?: AS deps)?$/);
  assert.match(df,/USER 10001:10001/);assert.match(df,/EXPOSE 8080/);assert.match(df,/--ignore-scripts/);assert.match(df,/--bin-links=false/);
  assert.doesNotMatch(df,/DATABASE_URL|^ADD |^COPY \. /m);
});
