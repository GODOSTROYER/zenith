/** Retain finite facts, never raw repository strings/command/credential material.
 * A successful draft stage is NOT certification of compatibility. */
import {z} from 'zod';
import {checkHealthPath} from '@/lib/domain/health-path';
import {looksSecretKey} from '@/lib/resources/secrets';
import type {SourceInspection} from './inspect';

export const executionKeyPattern=/^[A-Z_][A-Z0-9_]{0,62}$/;
export const reservedExecutionKey=(key:string)=>/^(?:AWS_|ZENITH_|ECS_|LD_|DYLD_|GITHUB_|NPM_CONFIG_|BASH_ENV$|ENV$|PATH$|NODE_OPTIONS$|PYTHONPATH$)/.test(key)||/^(?:(?:NEXT_PUBLIC|VITE|PUBLIC)_)?SUPABASE_(?:SERVICE_ROLE|SECRET|ADMIN|MANAGEMENT|ACCESS_TOKEN)(?:_|$)/.test(key);
const datastoreNames=['postgres','redis','object_store','queue','email','mysql','mongodb','rabbitmq','kafka','sqlite','supabase-auth'] as const;
const classification=z.enum(['secret','config']);
export const requirementsSchema=z.strictObject({
 format:z.literal('zenith.github.runtime-requirements.v1'),
 state:z.enum(['complete','incomplete','ambiguous','unsupported']),
 port:z.number().int().min(1).max(65535).nullable(),
 healthPath:z.string().max(140).refine(v=>checkHealthPath(v).ok && !/[?#]/.test(v)).nullable(),
 variables:z.array(z.strictObject({name:z.string().regex(executionKeyPattern),classification})).max(32),
 dependencies:z.array(z.enum(datastoreNames)).max(12)
});
export const basicSupabaseKey=(key:string)=>/^(?:(?:NEXT_PUBLIC|VITE|PUBLIC)_)?SUPABASE_(?:ANON|PUBLISHABLE)_KEY$/.test(key);
export type ExecutionRequirements=z.infer<typeof requirementsSchema>;
const held=(state:ExecutionRequirements['state']):ExecutionRequirements=>({format:'zenith.github.runtime-requirements.v1',state,port:null,healthPath:null,variables:[],dependencies:[]});
const safe = (t:string)=>/^Public hostname for [a-z0-9-]+ is the placeholder [a-z0-9.-]+: supply a real DNS name \(DNS is not configured by analysis\)\.$/.test(t) ||
 /^No health endpoint (?:was inferred for the primary service\.|(?:was found|found) for [^\n]{1,100}: add [^\n]{1,160}\.)$/i.test(t) ||
 /^The listening port of [^\n]{1,100} could not be determined\.$/i.test(t) ||
 /^[A-Za-z0-9, ._-]{1,220} needs? [0-9]+ secret value\(s\) set in the vault: [A-Z0-9_ ,.]+\. Only the names are in the manifest\.$/.test(t) ||
 /^[A-Za-z0-9, ._-]{1,220} reads? [0-9]+ config variable\(s\) with no default in code: [A-Z0-9_ ,.]+\. Provide values if they are needed\.$/.test(t);
const dependencySet=new Set<string>(datastoreNames);
export function githubExecutionRequirements(observed:SourceInspection,root:string):ExecutionRequirements{
 const p=observed.plan;
 if(!p||observed.execution!=='static_only'||observed.viaBinding!==true||observed.truncated!==false||!observed.selected||
 observed.selected.root!==root||observed.selected.strategy!=='dockerfile'||observed.selected.needsDockerfile!==false||!p.proposal||
 p.needsAppChoice!==false||(p.root!==undefined&&p.root!==root)||!Array.isArray(p.services)||!Array.isArray(p.envVars)||!Array.isArray(p.datastores)||!Array.isArray(p.migrations))return held('incomplete');
 if(!observed.integrationHints||observed.integrationHints.incomplete)return held('incomplete');
 if(observed.integrationHints?.unsupported)return held('unsupported');
 const web=p.services.filter(s=>s.root===root);
 if(web.length!==1||web[0].kind!=='web'||web[0].confidence==='low'||p.migrations.some(m=>m.root===root))return held('unsupported');
 if(!Array.isArray(p.risks)||!Array.isArray(p.unknowns)||!Array.isArray(p.proposal.unresolved)||!Array.isArray(observed.unknowns)||
 [...p.risks,...p.unknowns,...p.proposal.unresolved,...observed.unknowns].some(t=>typeof t!=='string'||!safe(t)))return held('ambiguous');
 // An app under another root cannot donate config, a secret or a dependency.
 const names=new Map<string, 'secret'|'config'>(), deps=new Set<string>();
 if(observed.integrationHints?.supabase)deps.add('supabase-auth');if(observed.integrationHints?.postgres)deps.add('postgres');
 for(const v of p.envVars){
  if(!Array.isArray(v.roots)||v.roots.length===0)return held('ambiguous');
  if(!v.roots.includes(root))continue;
  if(!executionKeyPattern.test(v.name)||reservedExecutionKey(v.name)||names.has(v.name)|| !['secret','config'].includes(v.classification))return held('unsupported');
  const secret=looksSecretKey(v.name)||/(?:DATABASE_URL|POSTGRES_URL|SUPABASE_.*KEY)$/.test(v.name);
  names.set(v.name,secret?'secret':v.classification);
  if(/^(?:(?:NEXT_PUBLIC|VITE|PUBLIC)_)?SUPABASE_(?:URL|ANON_KEY|PUBLISHABLE_KEY|SERVICE_ROLE_KEY)$/.test(v.name))deps.add('supabase-auth');
  if(/^(?:DATABASE_URL|POSTGRES_URL)$/.test(v.name))deps.add('postgres');
 }
 for(const d of p.datastores)if(d.root===root){if(!dependencySet.has(d.kind))return held('unsupported');deps.add(d.kind);}
 if(names.size>32 || [...deps].some(k=>k!=='postgres'&&k!=='supabase-auth'))return held('unsupported');
 const s=web[0];const bounded=requirementsSchema.safeParse({format:'zenith.github.runtime-requirements.v1',state:'complete',port:s.port??null,healthPath:s.healthPath??null,
 variables:[...names].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([name,classification])=>({name,classification})),dependencies:[...deps].sort()});
 return bounded.success?bounded.data:held('incomplete');
}
