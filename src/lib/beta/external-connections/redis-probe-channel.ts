/** Maintained node-redis adapter. Only a qualified runner supplies the pinned
 * module and an already-connected kernel socket; no default import, network
 * dial, DNS resolver, URL, arbitrary command, redirect or credential source. */
import type {Socket} from "node:net";
import {Duplex} from "node:stream";
import {checkServerIdentity,TLSSocket,type ConnectionOptions} from "node:tls";
import {sha256Hex} from "@/lib/controlplane/digest";
import {CACHE_DRIVER_DIGEST,CACHE_LIMITS as B} from "./redis-probe-contract";
export interface CacheClientOptions{
 socket:ConnectionOptions&{tls:true;socket:Duplex;host:string;port:number;servername:string;ca:Buffer;connectTimeout:number;reconnectStrategy:()=>Error;keepAlive:false};
 database:0;disableOfflineQueue:true;commandsQueueMaxLength:3;
}
export interface FixedCacheClient{
 on(e:"error"|"reconnecting",f:()=>void):unknown;
 connect():Promise<unknown>;disconnect():Promise<unknown>;
 auth(input:{username:string;password:Buffer}):Promise<unknown>;ping():Promise<unknown>;aclWhoAmI():Promise<unknown>;
}
export interface ReviewedCacheDriver{
 /** Must be measured, not merely declared, by a separately trusted launcher. */
 artifactDigest:typeof CACHE_DRIVER_DIGEST;createClient(options:CacheClientOptions):FixedCacheClient;
}
const fail=()=>new Error("Cache identity channel unavailable.");
export interface NativeCacheChannel{
 hostname:string;peerIp:string;port:number;caDigest:string;
 readFixed(username:string,password:Uint8Array,signal:AbortSignal):Promise<{ping:"PONG";authenticatedAs:string}>;
 abort():void;
}
function watched<T>(effect:()=>Promise<T>,ms:number,signal:AbortSignal,close:()=>void):Promise<T>{
 return new Promise((yes,no)=>{
  if(signal.aborted||ms<=0){close();no(fail());return;}
  const clean=()=>{clearTimeout(t);signal.removeEventListener("abort",stop);};
  const stop=()=>{clean();close();no(fail());};const t=setTimeout(stop,ms);signal.addEventListener("abort",stop,{once:true});
  Promise.resolve().then(()=>{if(signal.aborted)throw fail();return effect();}).then(x=>{clean();yes(x);},()=>{clean();no(fail());});
 });
}
export async function establishCacheIdentityChannel(raw:Socket,target:{peerIp:string;port:number;hostname:string;caDigest:string;caPem:Uint8Array;expiresAt:number},driver:ReviewedCacheDriver,signal:AbortSignal):Promise<NativeCacheChannel>{
 let client:FixedCacheClient|undefined,transport:Duplex|undefined,watchdog:ReturnType<typeof setTimeout>|undefined;
 let closed=false,used=false,hostVerified=false;const {peerIp,port,hostname,caDigest}=target;
 const close=()=>{if(closed)return;closed=true;clearTimeout(watchdog);signal.removeEventListener("abort",close);
  // Closing the driver first synchronously disables its reconnect path. TLS
  // owns only a standard JS Duplex, never the raw network handle itself.
  try{void client?.disconnect().catch(()=>{});}catch{/* already closed */}
  if(transport&&!transport.destroyed)transport.destroy();if(!raw.destroyed)raw.destroy();
 };
 try{
  if(signal.aborted||raw.destroyed||raw.connecting||raw instanceof TLSSocket||raw.remoteAddress!==peerIp||raw.remotePort!==port||Date.now()>=target.expiresAt||
   driver.artifactDigest!==CACHE_DRIVER_DIGEST||target.caPem.byteLength<64||target.caPem.byteLength>65536||sha256Hex(target.caPem)!==caDigest||
   !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(hostname))throw fail();
  raw.on("error",()=>{});signal.addEventListener("abort",close,{once:true});
  const baseline=raw.bytesRead;let bytes=0;
  // Pass encrypted bytes through Node's documented Duplex TLS transport,
  // not through a second native wrapper borrowing the same TCP handle. An
  // absolute bound applies while bytes arrive, before the driver's decoder.
  raw.pause();
  const incoming=(chunk:Buffer)=>{if(closed)return;bytes+=chunk.length;
   if(bytes>65536){close();return;}if(!transport?.push(chunk))raw.pause();
  };
  const ended=()=>{if(!closed)transport?.push(null);};
  transport=new Duplex({readableHighWaterMark:16384,writableHighWaterMark:16384,
   read(){if(!closed)raw.resume();},
   write(chunk:Buffer,_encoding,done){if(closed||raw.destroyed){close();done();return;}
    raw.write(chunk,e=>{if(e)close();done();});
   },
   final(done){if(!raw.destroyed)raw.end();done();},
   destroy(_error,done){raw.off("data",incoming);raw.off("end",ended);raw.off("close",ended);
    if(!raw.destroyed)raw.destroy();
    // The TLS owner already reports the negotiation/command outcome. This
    // orderly descriptor teardown must not synthesize a second AbortError.
    done(null);
   }
  });
  transport.on("error",close);raw.on("error",close);raw.on("end",ended);raw.on("close",ended);raw.on("data",incoming);
  watchdog=setTimeout(close,Math.min(B.connectMs+B.operationMs+250,target.expiresAt-Date.now()));watchdog.unref();
  // Exact audited node-redis: v4.5.1 Debian packaging / @redis/client 1.4.2.
  // No name, credential, selected database, readonly flag, HELLO, periodic
  // ping, subscriptions, discovery or writable namespace. TLS .connect waits
  // for secureConnect before the zero-command startup initializer completes.
  const c=client=driver.createClient({socket:{tls:true,socket:transport,host:peerIp,port,servername:hostname,ca:Buffer.from(target.caPem),rejectUnauthorized:true,minVersion:"TLSv1.3",maxVersion:"TLSv1.3",
   checkServerIdentity:(observed,cert)=>{const error=checkServerIdentity(hostname,cert);if(observed!==hostname||error)return error??fail();hostVerified=true;},
   connectTimeout:Math.min(B.connectMs,Math.max(1,target.expiresAt-Date.now())),keepAlive:false,reconnectStrategy:()=>fail()},
   database:0,disableOfflineQueue:true,commandsQueueMaxLength:3});
  c.on("error",close);c.on("reconnecting",close);
  await watched(()=>c.connect(),Math.min(B.connectMs,target.expiresAt-Date.now()),signal,close);
  const alive=()=>{if(closed||signal.aborted||raw.destroyed||Date.now()>=target.expiresAt||raw.bytesRead-baseline>65536)throw fail();};
  alive();if(!hostVerified||raw.remoteAddress!==peerIp||raw.remotePort!==port)throw fail();
  return {peerIp,port,hostname,caDigest,abort:close,async readFixed(username,password,qsignal){
   const end=Math.min(Date.now()+B.operationMs,target.expiresAt);
   const check=()=>{alive();if(qsignal.aborted||Date.now()>=end)throw fail();};
   if(used||!/^[A-Za-z][A-Za-z0-9_-]{0,62}$/.test(username)||username.toLowerCase()==="default"||!(password instanceof Uint8Array)||password.length<1||password.length>4096){close();throw fail();}
   used=true;const secret=Buffer.from(password);
   try{
    check();const auth=await watched(()=>c.auth({username,password:secret}),end-Date.now(),qsignal,close);secret.fill(0);
    check();if(auth!=="OK")throw fail();
    const pong=await watched(()=>c.ping(),end-Date.now(),qsignal,close);
    check();if(pong!=="PONG")throw fail();
    const who=await watched(()=>c.aclWhoAmI(),end-Date.now(),qsignal,close);
    check();if(who!==username)throw fail();return {ping:"PONG",authenticatedAs:who};
   }catch{throw fail();}finally{secret.fill(0);close();}
  }};
 }catch{close();throw fail();}
}
