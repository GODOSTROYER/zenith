/** Developer fixture only; never accepts a hosted DSN, an existing process or
 * a public IP. No global packages or runtime dependencies are installed. */
import {createHash,randomBytes} from "node:crypto";
import {execFileSync,spawn,type ChildProcess} from "node:child_process";
import {access,mkdtemp,readFile,readdir,realpath,rm,stat,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {createServer,connect} from "node:net";
import {tmpdir} from "node:os";
import {basename,isAbsolute,join,relative} from "node:path";
import type {AddressInfo} from "node:net";
import type {CacheClientOptions,FixedCacheClient,ReviewedCacheDriver} from "@/lib/beta/external-connections/redis-probe-channel";
import {CACHE_DRIVER_DIGEST} from "@/lib/beta/external-connections/redis-probe-contract";
const sha=(x:string|Uint8Array)=>createHash("sha256").update(x).digest("hex");
const pkgNames=["@redis/client","cluster-key-slot","generic-pool","yallist"] as const;
const versions=["1.4.2","1.1.2","3.9.0","4.0.0"];
const serverDigests={redis:"b747f74364ce61350ce4d2cd0e38ca2eacbfa7fe6f3a2560483ab6403a2e8573",valkey:"f61cde9745537a2a55f38c2ff6d062af9e5b6b1a6331934d0c21c3afcbd0b364"} as const;
type TraceDriver={createClient(o:Record<string,unknown>):FixedCacheClient&{sendCommand(a:string[]):Promise<unknown>}};
async function auditedClient(stage:string){
 const root=join(stage,"usr/share/nodejs"),paths:string[]=[];
 async function walk(p:string){for(const item of await readdir(p,{withFileTypes:true})){const f=join(p,item.name);if(item.isSymbolicLink())throw Error("Unexpected fixture module symlink");if(item.isDirectory())await walk(f);else if(item.isFile()&&/\.(js|json)$/.test(f))paths.push(relative(root,f));}}
 for(const [i,n] of pkgNames.entries()){const dir=join(root,n);if(await realpath(dir)!==dir||JSON.parse((await readFile(join(dir,"package.json"),"utf8"))).version!==versions[i])throw Error("Unexpected fixture module");await walk(dir);}
 paths.sort();const h=createHash("sha256");for(const p of paths)h.update(p+"\0"+sha(await readFile(join(root,p)))+"\n");
 if(paths.length!==374||h.digest("hex")!==CACHE_DRIVER_DIGEST)throw Error("Unqualified fixture client bytes");
 const r=createRequire(join(root,"@redis/client/package.json"));
 for(const n of pkgNames.slice(1))if(!(await realpath(r.resolve(n))).startsWith(join(root,n)+"/"))throw Error("Fixture dependency resolution out of scope (set NODE_PATH to the verified stage)");
 const mod:TraceDriver=r(join(root,"@redis/client"));
 const driver:ReviewedCacheDriver={artifactDigest:CACHE_DRIVER_DIGEST,createClient:(o:CacheClientOptions)=>mod.createClient({...o})};
 return {mod,driver};
}
export async function disposableCache(engine:keyof typeof serverDigests,stageHint:string){
 if(!isAbsolute(stageHint)||process.getuid?.()===0||process.env.NODE_ENV!=="test")throw Error("Fresh, non-root approved local fixture is required");
 const fixtureRoot=process.env.ZENITH_CACHE_NATIVE_TEST_ROOT;
 if(!fixtureRoot||fixtureRoot!==tmpdir()||await realpath(fixtureRoot)!==fixtureRoot||!/^\/tmp\/zenith-standalone-cache-suite-[A-Za-z0-9]{6}$/.test(fixtureRoot)||
  (await stat(fixtureRoot)).uid!==process.getuid?.()||((await stat(fixtureRoot)).mode&0o777)!==0o700)throw Error("Use the dedicated disposable cache fixture launcher");
 const stage=await realpath(stageHint),exe=join(stage,"usr/bin",engine+"-server"),ef=await realpath(exe),lib=join(stage,"usr/lib/x86_64-linux-gnu");
 if(!ef.startsWith(stage+"/")||sha(await readFile(ef))!==serverDigests[engine]||(await readdir(lib)).sort().join(",")!=="liblzf.so.1,liblzf.so.1.5"||
  !(await realpath(join(lib,"liblzf.so.1"))).startsWith(lib+"/")||sha(await readFile(join(lib,"liblzf.so.1")))!=="d8289e285ff229271f7b402d71b4cf8021711775d98112abfdce25ae1e3a57a2")throw Error("Unqualified test server or dependencies");
 const {mod,driver}=await auditedClient(stage),base=await mkdtemp(join(tmpdir(),"zenith-cache-probe-")),ip="127.0.0.1",hostname="cache.probe.example.org",user="identity_reader",traceUser="trace_reader",pw=randomBytes(32).toString("hex"),tracePw=randomBytes(32).toString("hex");
 const env:NodeJS.ProcessEnv={NODE_ENV:"test",PATH:"/usr/bin:/bin",HOME:base,TZ:"UTC",LANG:"C",LC_ALL:"C",LD_LIBRARY_PATH:lib};
 const quiet=(args:string[])=>{try{execFileSync("/usr/bin/openssl",args,{env,timeout:12000,stdio:"pipe"});}catch{throw Error("Disposable TLS setup failed");}};
 const caPath=join(base,"ca.pem"),caKey=join(base,"ca.key"),leaf=join(base,"leaf.pem"),leafKey=join(base,"leaf.key"),csr=join(base,"leaf.csr"),ext=join(base,"extensions"),conf=join(base,"standalone.conf"),acl=join(base,"checks.acl"),log=join(base,"server.log");
 let child:ChildProcess|undefined,admin:ReturnType<TraceDriver["createClient"]>|undefined;
 const cleanup=async()=>{if(admin)await admin.disconnect().catch(()=>{});if(child&&child.exitCode===null&&child.signalCode===null){
  const owned=child;await new Promise<void>(r=>{const watchdog=setTimeout(()=>owned.kill("SIGKILL"),3000);owned.once("exit",()=>{clearTimeout(watchdog);r();});owned.kill("SIGTERM");});}
  if(basename(base).startsWith("zenith-cache-probe-"))await rm(base,{recursive:true,force:true});};
 try{
  quiet(["req","-x509","-newkey","rsa:2048","-nodes","-sha256","-days","1","-subj","/CN=Disposable Fixture Root","-addext","basicConstraints=critical,CA:TRUE","-addext","keyUsage=critical,keyCertSign,cRLSign","-keyout",caKey,"-out",caPath]);
  quiet(["req","-new","-newkey","rsa:2048","-nodes","-sha256","-subj","/CN="+hostname,"-keyout",leafKey,"-out",csr]);await writeFile(ext,"basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:"+hostname+"\n");
  quiet(["x509","-req","-sha256","-days","1","-in",csr,"-CA",caPath,"-CAkey",caKey,"-CAcreateserial","-extfile",ext,"-out",leaf]);
  const wrongPath=join(base,"wrong.pem");quiet(["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=Wrong Fixture Root","-keyout",join(base,"wrong.key"),"-out",wrongPath]);
  const ca=await readFile(caPath),wrongCa=await readFile(wrongPath);
  const port=await new Promise<number>((yes,no)=>{const srv=createServer();srv.on("error",no);srv.listen(0,ip,()=>{const p=(srv.address() as AddressInfo).port;srv.close(e=>e?no(e):yes(p));});});
  await writeFile(acl,`user default off\nuser ${user} on #${sha(pw)} -@all +ping +acl|whoami\nuser ${traceUser} on #${sha(tracePw)} -@all +info +slowlog|get\n`,{mode:0o600});
  await writeFile(conf,`bind 127.0.0.1\nport 0\ntls-port ${port}\ntls-cert-file ${leaf}\ntls-key-file ${leafKey}\ntls-ca-cert-file ${caPath}\ntls-auth-clients no\ntls-protocols "TLSv1.3"\nprotected-mode yes\nsave ""\nappendonly no\ncluster-enabled no\nslowlog-log-slower-than 0\nslowlog-max-len 32\nmaxmemory 16mb\nmaxclients 8\naclfile ${acl}\nlogfile ${log}\ndir ${base}\n`,{mode:0o600});
  child=spawn(exe,[conf],{stdio:"ignore",cwd:base,env});child.on("error",()=>{});
  if(!child.pid)throw Error("Disposable server failed to start");await writeFile(join(base,"child.pid"),String(child.pid),{mode:0o600});
  let ready=false;for(let i=0;i<80&&!ready;i++){if(child.exitCode!==null||child.signalCode!==null)throw Error("Disposable standalone server failed");try{await access(log);ready=(await readFile(log,"utf8")).includes("Ready to accept");}catch{}if(!ready)await new Promise(r=>setTimeout(r,40));}
  if(!ready)throw Error("Disposable standalone server not ready");
  const socket=()=>new Promise<ReturnType<typeof connect>>((yes,no)=>{const x=connect({host:ip,port});x.once("connect",()=>yes(x));x.once("error",no);});
  // Different scoped fixture-only observer; production probe has no INFO or
  // admin surface. A persistent observer avoids changing AUTH between samples.
  admin=mod.createClient({socket:{tls:true,host:ip,port,servername:hostname,ca,rejectUnauthorized:true,minVersion:"TLSv1.3",maxVersion:"TLSv1.3",reconnectStrategy:()=>Error("stop")},disableOfflineQueue:true,username:traceUser,password:tracePw});
  admin.on("error",()=>{});await admin.connect();const a=admin;
  const stats=async()=>{const raw=await a.sendCommand(["INFO","COMMANDSTATS"]);if(typeof raw!=="string")throw Error("No fixture command statistics");const d:Record<string,number>={};for(const m of raw.matchAll(/^cmdstat_([^:]+):calls=(\d+)/gm))d[m[1]]=Number(m[2]);return d;};
  // Keep only numeric entry IDs and command *names*. Never retain the rest
  // of a command, address, client identity, AUTH arguments or the raw trace.
  const commandNames=async()=>{const rr=await a.sendCommand(["SLOWLOG","GET","32"]);if(!Array.isArray(rr))throw Error("Missing fixture command chronology");
   return rr.flatMap((entry:unknown)=>{if(!Array.isArray(entry)||!Number.isSafeInteger(entry[0])||!Array.isArray(entry[3])||typeof entry[3][0]!=="string")return [];
    const name=entry[3][0].toUpperCase();return [{id:Number(entry[0]),name:name==="ACL"&&String(entry[3][1]).toUpperCase()==="WHOAMI"?"ACL WHOAMI":name}];}).sort((a,b)=>a.id-b.id);};
  return {engine,hostname,ip,port,user,password:Buffer.from(pw),ca,wrongCa,driver,socket,stats,commandNames,cleanup};
 }catch(e){await cleanup();throw e;}
}
