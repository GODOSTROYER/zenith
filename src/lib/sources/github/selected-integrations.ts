/** Static hints from the *selected app's* dependency manifests. Never execute
 * source, resolve package metadata online, echo values, or inspect a neighbour.
 * Network admission is deny-by-default even when static analysis misses a call. */
import {isBasicSupabaseAuthPath} from '../supabase-auth-contract';
import type {RepoSnapshot} from '@/lib/analysis/types';
export type KnownIntegrations={postgres:boolean;supabase:boolean;unsupported:boolean;incomplete:boolean};
export function selectedIntegrations(snapshot:RepoSnapshot,root:string):KnownIntegrations {
 const r:KnownIntegrations={postgres:false,supabase:false,unsupported:false,incomplete:false};
 const base=root?root+'/':'',names=new Set<string>();
 const refused=new Set(['traversal','absolute_path','bad_path','path_too_long','too_deep','duplicate','symlink','hardlink','special_entry','oversize','limit_kept_files','limit_kept_bytes','limit_entries']);
 if(snapshot.truncated||snapshot.skipped?.some(s=>s.count>0&&refused.has(s.reason)))r.incomplete=true;
 for(const f of snapshot.files){
   if(!f.path.startsWith(base))continue;
   const path=f.path.slice(base.length);if(path.includes('/'))continue;
   if(path==='package.json'){
    try{
      const x:unknown=JSON.parse(f.content);if(!x||typeof x!=='object'||Array.isArray(x)){r.incomplete=true;continue;}
      for(const k of ['dependencies','optionalDependencies','peerDependencies']){
       const list=(x as Record<string,unknown>)[k];if(list===undefined)continue;
       if(!list||typeof list!=='object'||Array.isArray(list)){r.incomplete=true;continue;}
       for(const n of Object.keys(list))names.add(n.toLowerCase());
      }
    }catch{r.incomplete=true;}
   } else if(/^requirements(?:[.-][a-z0-9_-]+)?\.txt$/.test(path)){
    for(const line of f.content.split('\n')){const n=line.trim().match(/^([a-z][a-z0-9_.-]*)(?:\s|\[|[=><!~;#]|$)/i)?.[1];if(n)names.add(n.toLowerCase());}
   } else if(path==='pyproject.toml'){
    for(const match of f.content.matchAll(/(?:^\s*|["'])(supabase(?:-py)?|asyncpg|psycopg(?:2(?:-binary)?)?|pymongo|redis|boto3|stripe|twilio)(?:\s*[=<>!~;,"']|\s*$)/gmi))names.add(match[1].toLowerCase());
   }
 }
 for(const n of names){
  if(['@supabase/supabase-js','@supabase/auth-js','@supabase/ssr','supabase','supabase-py'].includes(n))r.supabase=true;
  if(['pg','postgres','pg-promise','psycopg','psycopg2','psycopg2-binary','asyncpg'].includes(n))r.postgres=true;
  if(['stripe','twilio','mongodb','mongoose','pymongo','redis','ioredis','mysql','mysql2','kafkajs','amqplib','boto3','aws-sdk','@supabase/storage-js','@supabase/realtime-js','@supabase/functions-js'].includes(n)||n.startsWith('@aws-sdk/client-'))r.unsupported=true;
 }
 // Supabase's broad client also implements PostgREST, Storage, Functions and
 // Realtime. Its presence alone is not evidence of Auth-only traffic. We use
 // a conservative source gate as well as a separately commissioned Auth-only
 // egress policy; the static hint is never network authorization.
 if(r.supabase){
  const childRoots=snapshot.files.filter(f=>f.path.startsWith(base)).map(f=>f.path.slice(base.length))
   .filter(path=>path.includes('/')&&/(?:^|\/)(?:package\.json|pyproject\.toml|requirements\.txt)$/.test(path)).map(path=>path.slice(0,path.lastIndexOf('/'))+'/');
  const rooted=snapshot.files.filter(f=>f.path.startsWith(base)&&/\.(?:[cm]?[jt]sx?|py)$/.test(f.path)&&!childRoots.some(p=>f.path.slice(base.length).startsWith(p)));
  let auth=false,other=false;const aliases=new Set(['supabase','sb','client']),direct=new Set<string>();
  // Gather across files so a separately exported initialized client is not a different policy surface.
  for(const f of rooted)for(const m of f.content.matchAll(/\b([a-zA-Z_$][\w$]*)\s*(?::\s*\w+\s*)?=\s*(?:\w+\.)?(?:create(?:Browser|Server)?Client|create_client)\s*\(/g))aliases.add(m[1]);
  if(names.has('@supabase/auth-js')){
   const constructors=new Set(['AuthClient','GoTrueClient']);
   for(const f of rooted)for(const m of f.content.matchAll(/\b(?:AuthClient|GoTrueClient)\s+(?:as\s+|:\s*)([A-Za-z_$][\w$]*)/g))constructors.add(m[1]);
   for(const f of rooted)for(const m of f.content.matchAll(/\b([a-zA-Z_$][\w$]*)\s*=\s*new\s+(?:[A-Za-z_$][\w$]*\.)?([A-Za-z_$][\w$]*)\s*\(/g))if(constructors.has(m[2]))direct.add(m[1]);
  }
  const availableAuth=new Set(['getUser','get_user','getSession','get_session','signInWithPassword','sign_in_with_password','refreshSession','refresh_session','signOut','sign_out']);
  for(const f of rooted){
   for(const m of f.content.matchAll(/\b([a-zA-Z_$][\w$]*)\s*(?:\?\.|\.)\s*auth\s*(?:\?\.|\.)\s*([a-zA-Z_]\w*)/g)){
    if(!aliases.has(m[1]))continue;if(availableAuth.has(m[2]))auth=true;else other=true;
   }
   for(const m of f.content.matchAll(/\b([a-zA-Z_$][\w$]*)\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)/g)){
    if(!direct.has(m[1]))continue;if(availableAuth.has(m[2]))auth=true;else other=true;
   }
   for(const m of f.content.matchAll(/\/auth\/v1\/([^\s'"`<>)]*)/g)){
    if(isBasicSupabaseAuthPath('/auth/v1/'+m[1]))auth=true;else other=true;
   }
   for(const m of f.content.matchAll(/\b([a-zA-Z_$][\w$]*)\s*(?:\?\.|\.)\s*(storage|functions|realtime|postgrest|schema|table|rpc|from_?|channel|removeChannel|removeAllChannels)\b/g))if(aliases.has(m[1]))other=true;
   for(const m of f.content.matchAll(/\b([a-zA-Z_$][\w$]*)\s*(?:\?\.)?\s*\[/g))if(aliases.has(m[1])||direct.has(m[1]))other=true;
   if(/\/(?:storage|rest|functions|realtime)\/v1(?:\/|\b)/.test(f.content))other=true;
  }
  if(other)r.unsupported=true;else if(!auth)r.incomplete=true;
 }
 return r;
}
