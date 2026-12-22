import {describe,expect,it} from 'vitest';
import {analyzeRepository,snapshotFromFiles} from '@/lib/analysis';
import {summarizeForSource} from '@/lib/analysis/summary';
import {selectedIntegrations} from '@/lib/sources/github/selected-integrations';
import {githubExecutionRequirements} from '@/lib/sources/github/execution-requirements';
import type {SourceInspection} from '@/lib/sources/github/inspect';

export const cleanFiles={'package.json':JSON.stringify({name:'portfolio',engines:{node:'22.x'},scripts:{start:'node server.js'},dependencies:{express:'4.0.0'}}),'Dockerfile':'FROM node:22.22.2-alpine\nWORKDIR /app\nCOPY . .\nEXPOSE 8080\nHEALTHCHECK CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1\nCMD ["node","server.js"]\n','server.js':'const app=require("express")();app.get("/healthz",(_,res)=>res.send("ok"));app.listen(8080);\n'};
function inspect(files:Record<string,string>=cleanFiles,root=''):SourceInspection{
 const snapshot=snapshotFromFiles(files,{source:{kind:'github',repo:'https://github.com/fixture/portfolio',commit:'a'.repeat(40),ref:'main'}}),a=analyzeRepository(snapshot),plan=summarizeForSource(a,{root}),b=plan.builds.find(x=>x.root===root);
 const selected=b&&{root:b.root,strategy:b.strategy,dockerfile:b.dockerfile,language:b.language,needsDockerfile:b.needsDockerfile,confidence:'high' as const,note:''};
 return {owner:'fixture',repo:'portfolio',repositoryId:99,commitSha:'a'.repeat(40),viaBinding:true,bindingId:'git-source',bindingVersion:1,candidates:selected?[selected]:[],selected,
 monorepo:false,truncated:a.truncated,unknowns:[...a.unknowns],execution:'static_only',plan,integrationHints:selectedIntegrations(snapshot,root)};
}
describe('immutable requirements from the actually selected app',()=>{
 it('accepts a real analyzed bounded web runtime, not a client flag',()=>{
  const d=inspect(),r=githubExecutionRequirements(d,'');expect(r,JSON.stringify({r,unknowns:d.unknowns,risks:d.plan.risks,unresolved:d.plan.proposal?.unresolved})).toMatchObject({state:'complete',port:8080,healthPath:'/healthz',variables:[],dependencies:[]});
 });
 it('withdraws support for truncation, unknown risk, missing source grant, worker-only, multiple processes or migration',()=>{
  const d=inspect();for(const candidate of [{...d,truncated:true},{...d,integrationHints:undefined},{...d,viaBinding:false},{...d,unknowns:['Unclassified instruction']},{...d,plan:{...d.plan,services:[]}},{...d,plan:{...d.plan,services:[...d.plan.services,{...d.plan.services[0],kind:'worker'}]}},{...d,plan:{...d.plan,migrations:[{root:'',tool:'custom',command:'PRIVATE_MIGRATION_CMD'}]}}]){
   const r=githubExecutionRequirements(candidate,'');expect(r.state).not.toBe('complete');expect(JSON.stringify(r)).not.toContain('PRIVATE');}
 });
 it('retains only detected scoped keys/classification and rejects reserved execution variables',()=>{
  const d=inspect(),v={name:'SERVICE_TOKEN',classification:'config' as const,roots:['']};
  const r=githubExecutionRequirements({...d,plan:{...d.plan,envVars:[v,{...v,name:'SIBLING',roots:['another']},{...v,name:'DATABASE_URL'}]}},'');
  expect(r.variables).toEqual([{name:'DATABASE_URL',classification:'secret'},{name:'SERVICE_TOKEN',classification:'secret'}]);expect(r.dependencies).toEqual(['postgres']);
  expect(githubExecutionRequirements({...d,plan:{...d.plan,envVars:[{...v,name:'AWS_PROFILE'}]}},'').state).toBe('unsupported');
 });
 it('derives Node/Python integration hints from the actual selected app only, never raw source',()=>{
  const files={'apps/one/package.json':JSON.stringify({dependencies:{'@supabase/supabase-js':'2.2.0',pg:'8'}}),'apps/one/server.js':'const client = createClient(); client.auth.getUser();','apps/two/requirements.txt':'stripe==2.0','apps/one/nested/package.json':'{"dependencies":{"redis":"7"}}'};
  const snap=snapshotFromFiles(files);expect(selectedIntegrations(snap,'apps/one')).toEqual({supabase:true,postgres:true,unsupported:false,incomplete:false});
  expect(selectedIntegrations(snap,'apps/two')).toMatchObject({supabase:false,unsupported:true});expect(selectedIntegrations(snapshotFromFiles({'package.json':'not-json'}),'').incomplete).toBe(true);
  const d=inspect();expect(githubExecutionRequirements({...d,integrationHints:selectedIntegrations(snap,'apps/one')},'').dependencies).toEqual(['postgres','supabase-auth']);
  expect(githubExecutionRequirements({...d,integrationHints:selectedIntegrations(snap,'apps/two')},'').state).toBe('unsupported');
 });
 it('does not treat the broad Supabase SDK as auth, and refuses detected alternate services even when auth is also used',()=>{
  const common={'package.json':JSON.stringify({dependencies:{'@supabase/supabase-js':'2'}})};
  expect(selectedIntegrations(snapshotFromFiles(common),'')).toMatchObject({supabase:true,incomplete:true});
  const f=(op:string)=>selectedIntegrations(snapshotFromFiles({...common,'app.js':'const tenantServer = createClient();tenantServer.auth.getUser();'+op,
   'sibling/package.json':'{"name":"unrelated"}','sibling/index.js':'client.storage.from("elsewhere")'}),'');
  expect(f('Buffer.from("test");')).toMatchObject({unsupported:false,incomplete:false});
  for(const op of ['tenantServer.from("posts");','tenantServer.storage.listBuckets();','tenantServer.functions.invoke("webhook");','tenantServer.rpc("calc");','tenantServer.channel("rooms");','tenantServer[method]();','fetch("/rest/v1/posts");','tenantServer.auth.admin.createUser();','tenantServer.auth.signUp();','fetch("/auth/v1/settings");'])expect(f(op)).toMatchObject({unsupported:true});
 });
 it('checks the direct Auth SDK as a bounded basic client rather than implicit admin/signup authorization',()=>{
  const m={'package.json':JSON.stringify({dependencies:{'@supabase/auth-js':'2'}})};
  const run=(code:string)=>selectedIntegrations(snapshotFromFiles({...m,'app.js':code}),'');
  expect(run('const x=1')).toMatchObject({supabase:true,incomplete:true});
  const js='import {AuthClient as Session} from "@supabase/auth-js";const a = new Session();a.getUser();';
  expect(run(js)).toMatchObject({supabase:true,incomplete:false,unsupported:false});
  for(const op of ['a.admin.createUser();','a.signUp();','a[method]();','fetch("/auth/v1/token?grant_type=pkce")','fetch("/auth/v1/user/subscription")'])expect(run(js+op)).toMatchObject({unsupported:true});
  const d=inspect();for(const name of ['SUPABASE_SERVICE_ROLE_KEY','SUPABASE_SECRET_KEY','NEXT_PUBLIC_SUPABASE_ACCESS_TOKEN'])expect(githubExecutionRequirements({...d,plan:{...d.plan,envVars:[{name,classification:'secret',roots:['']}] }},'').state).toBe('unsupported');
 });
});
