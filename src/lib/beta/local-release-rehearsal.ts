/** Server-only. Explicit LOCAL control-ledger rehearsal; never enables real dispatch. */
function loopback(u: URL){return ['127.0.0.1','[::1]','localhost'].includes(u.hostname.toLowerCase());}
export function localRehearsalOrigin(s?:string){try{const u=new URL(s??'');return ['http:','https:'].includes(u.protocol)&&loopback(u)&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/';}catch{return false;}}
function localDbTarget(s?:string){try{const u=new URL(s??'');if(!['postgres:','postgresql:'].includes(u.protocol)||!loopback(u)||!u.username||!u.port||!/^\/[A-Za-z0-9_-]+$/.test(u.pathname)||u.hash||[...u.searchParams].length>1||[...u.searchParams].some(([k,v])=>k!=='sslmode'||!['require','verify-full'].includes(v)))return;return {host:u.hostname,port:Number(u.port),database:u.pathname.slice(1),username:decodeURIComponent(u.username)};}catch{return;}}
export function localReleaseRehearsalEnabled(e:Readonly<Record<string,string|undefined>>=process.env):boolean {
  if(!['test','development'].includes(e.NODE_ENV??'')||e.ZENITH_LOCAL_RELEASE_REHEARSAL!=='1'||e.ZENITH_BETA_PROFILE!=='aws-private'||e.ZENITH_STORE!=='postgres'||e.ZENITH_PLATFORM_DB!=='postgres'||e.ZENITH_WAITLIST_GATE_ENABLED==='0'||e.ZENITH_DEMO_MODE==='1')return false;
  const a=localDbTarget(e.SUPABASE_DB_URL), b=localDbTarget(e.ZENITH_PLATFORM_DB_URL);
  return !!a&&!!b&&a.host===b.host&&a.port===b.port&&a.database===b.database&&localRehearsalOrigin(e.NEXT_PUBLIC_SUPABASE_URL)&&localRehearsalOrigin(e.ZENITH_PLATFORM_ORIGIN||e.ZENITH_AGENT_ORIGIN);
}

/** Internal transport proof of the actual opened native pool. Never use its credential or URL as UI data. */
export function localRehearsalPlatformTarget(e:Readonly<Record<string,string|undefined>>=process.env){return localReleaseRehearsalEnabled(e)?localDbTarget(e.ZENITH_PLATFORM_DB_URL):undefined;}
