/** Developer test helper only. Never opens an existing database, configuration, port, or user directory. */
import {execFileSync} from "node:child_process";
import {randomBytes} from "node:crypto";
import {access,mkdtemp,readFile,realpath,rm,writeFile} from "node:fs/promises";
import {createServer} from "node:net";
import {tmpdir} from "node:os";
import {basename,dirname,isAbsolute,join,resolve} from "node:path";
import type {AddressInfo} from "node:net";
import {openPlatformDb,type PlatformDbHandle} from "@/lib/controlplane/db";
import {isOpenedPlatformPostgresTarget} from "@/lib/controlplane/db/open";

type FixturePgEndpoint=Readonly<{host:"127.0.0.1";port:number;database:"postgres";username:string}>;
const allocated=new WeakMap<object,FixturePgEndpoint>();
/** Tests may seed a genuine driver only after this exact helper has attested its
 * own new cluster. Looks-like objects, arbitrary URLs and ambient DBs never qualify. */
export function ownedFixturePgEndpoint(value:unknown):FixturePgEndpoint|undefined{
 if(process.env.NODE_ENV!=="test"||typeof value!=="object"||value===null)return;
 const t=allocated.get(value);
 return t&&isOpenedPlatformPostgresTarget(value,t.host,t.port,t.database,t.username)?t:undefined;
}
export async function temporaryNativePostgres(raw:string){
 if(!isAbsolute(raw)||process.getuid?.()===0)throw Error("A non-root process and explicit local PostgreSQL binaries are required.");
 const bin=await realpath(raw),init=join(bin,"initdb"),ctl=join(bin,"pg_ctl");
 await Promise.all([access(init),access(ctl)]);
 const base=await mkdtemp(join(tmpdir(),"zenith-intake-fixture-")), data=join(base,"data"), pwd=join(base,"fresh.pw");
 const secret=randomBytes(32).toString("hex"),user="fixture_"+randomBytes(8).toString("hex");
 const scrub:NodeJS.ProcessEnv={NODE_ENV:"test",PATH:bin+":/usr/bin:/bin",HOME:base,LANG:"C",LC_ALL:"C",TZ:"UTC"};
 const child=(path:string,args:string[])=>{try{return execFileSync(path,args,{env:scrub,timeout:35_000,stdio:"pipe"});}
  catch{throw Error("Disposable PostgreSQL tool failed ("+basename(path)+"); no ambient credentials or DB used.");}};
 let active=false,attested=false,closing=false;
 const clients:PlatformDbHandle[]=[];
 const cleanup=async()=>{closing=true;attested=false;for(const c of clients)allocated.delete(c);await Promise.allSettled(clients.map(c=>c.close()));if(active){child(ctl,["-D",data,"-m","fast","-s","-w","stop"]);active=false;}
  if(basename(base).startsWith("zenith-intake-fixture-"))await rm(base,{recursive:true,force:true});};
 try{
  await writeFile(pwd,secret,{mode:0o600});
  const port=await new Promise<number>((yes,no)=>{const s=createServer();s.once("error",no);s.listen(0,"127.0.0.1",()=>{const port=(s.address() as AddressInfo).port;s.close(e=>e?no(e):yes(port));});});
  const debShare=resolve(bin,"../../../..","share/postgresql",basename(dirname(bin)));const relocated=await access(join(debShare,"postgres.bki")).then(()=>true,()=>false);
  child(init,["-D",data,"-U",user,"--auth-local=trust","--auth-host=scram-sha-256","--pwfile",pwd,"--no-locale","--encoding=UTF8",...(relocated?["-L",debShare]:[])]);
  await rm(pwd,{force:true});
  child(ctl,["-D",data,"-l",join(base,"postgres.log"),"-o","-h 127.0.0.1 -p "+port+" -k '' -c shared_buffers=16MB -c max_connections=12 -c ssl=off","-s","-w","start"]);active=true;
  const target:FixturePgEndpoint=Object.freeze({host:"127.0.0.1",port,database:"postgres",username:user});
  // Not "sslmode=disable": a query-free, complete URL is the real opener's
  // immutable target form. This server is synthetic, SCRAM and loopback only.
  const localUrl="postgres://"+user+":"+secret+"@127.0.0.1:"+port+"/postgres";
  const connect=async()=>{
   if(!active||closing)throw Error("Disposable PostgreSQL has stopped.");
   const db=await openPlatformDb({kind:"postgres",url:localUrl,migrate:false,max:1});clients.push(db);
   if(attested)allocated.set(db,target);return db;
  };
  const db=await connect();
  const own=await db.query<{u:string;ip:string;dir:string}>(`select current_user as u,host(inet_server_addr()) as ip,current_setting('data_directory') as dir`);
  if(own[0]?.u!==user||own[0]?.ip!=="127.0.0.1"||await realpath(own[0]?.dir)!==await realpath(data)||!(await readFile(join(data,"PG_VERSION"),"utf8")).trim())throw Error("Could not attest the fresh loopback-only PostgreSQL instance.");
  if(!isOpenedPlatformPostgresTarget(db,target.host,target.port,target.database,target.username))throw Error("Disposable PostgreSQL was not opened at the attested target.");
  attested=true;allocated.set(db,target);
  // Only structural values are exposed; no URL with password crosses the
  // fixture boundary. A product-code locator can compare this nonsecret URL
  // with the injected genuine driver already opened above.
  const publicLocator="postgres://"+user+"@127.0.0.1:"+port+"/postgres";
  return {db,connect,cleanup,target,publicLocator};
 }catch(e){await cleanup();throw e;}
}
