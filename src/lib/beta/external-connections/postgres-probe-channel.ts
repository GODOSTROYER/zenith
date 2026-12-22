/** Runner-internal. Takes an ALREADY CONNECTED socket. No socket creation,
 * DNS discovery, fallback, trust-store lookup or load-from-URL in this module.
 * PostgreSQL 17+ direct TLS/ALPN only; pre-17 and poolers are not qualified.
 */
import {type Socket} from "node:net";
import {checkServerIdentity,connect as tlsConnect,TLSSocket} from "node:tls";
import postgres from "postgres";
import {sha256Hex} from "@/lib/controlplane/digest";
import {PG_IDENTITY_SQL,PG_PROBE_BUDGET as B} from "./postgres-probe-contract";
const refused=()=>new Error("PostgreSQL identity channel unavailable.");
const role=/^[A-Za-z_][A-Za-z0-9_-]{0,62}$/;
export interface Pg17NativeChannel{
 readonly peerIpv4:string;readonly port:number;readonly hostname:string;readonly caBundleDigest:string;readonly tlsVersion:"TLSv1.2"|"TLSv1.3";
 readFixedIdentity(database:string,loginRole:string,password:Uint8Array,timeoutMs:number,signal:AbortSignal):Promise<{database:string;effectiveRole:string;loginRole:string;readOnly:true}>;
 abort():void;
}
/** Only a one-shot socket broker can open a peer. The core enforces private
 * IPv4:5432. This peer verifier ALSO compares the actual kernel tuple, so a
 * different address returned by that broker cannot be silently substituted.
 */
export async function establishPg17IdentityChannel(raw:Socket,target:Readonly<{
 peerIpv4:string;port:number;hostname:string;caBundleDigest:string;caPem:Uint8Array;expiresAt:number}>,signal:AbortSignal):Promise<Pg17NativeChannel>{
 let tls:TLSSocket|undefined,db:ReturnType<typeof postgres>|undefined;
 let closed=false,used=false;
 const {peerIpv4,port,hostname,caBundleDigest}=target;
 const close=()=>{if(closed)return;closed=true;signal.removeEventListener("abort",close);tls?.destroy();raw.destroy();if(db)void db.end({timeout:0}).catch(()=>{});};
 try{
  if(signal.aborted||raw.destroyed||raw.connecting||raw instanceof TLSSocket||raw.remoteAddress!==peerIpv4||raw.remotePort!==port||
   target.expiresAt<=Date.now()||target.caPem.byteLength<64||target.caPem.byteLength>64*1024||sha256Hex(target.caPem)!==caBundleDigest||
   !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(hostname))throw refused();
  raw.on("error",()=>{});signal.addEventListener("abort",close,{once:true});
  // Explicit CA replaces (does not extend) machine/Node defaults; no custom
  // authentication protocol. ALPN prevents cross-protocol credential delivery.
  const secure=tls=tlsConnect({socket:raw,servername:hostname,ca:Buffer.from(target.caPem),rejectUnauthorized:true,minVersion:"TLSv1.2",ALPNProtocols:["postgresql"],checkServerIdentity});
  secure.on("error",()=>{});
  await new Promise<void>((resolve,reject)=>{
   const clean=()=>{clearTimeout(t);secure.removeListener("secureConnect",yes);secure.removeListener("error",no);secure.removeListener("close",no);};
   const yes=()=>{clean();resolve();},no=()=>{clean();reject(refused());};
   const t=setTimeout(no,Math.min(B.connectMs,target.expiresAt-Date.now()));
   secure.once("secureConnect",yes);secure.once("error",no);secure.once("close",no);
  });
  const version=secure.getProtocol();
  if(signal.aborted||closed||secure.destroyed||!secure.authorized||secure.alpnProtocol!=="postgresql"||secure.remoteAddress!==peerIpv4||secure.remotePort!==port||
   version!=="TLSv1.2"&&version!=="TLSv1.3"||checkServerIdentity(hostname,secure.getPeerCertificate())!==undefined)throw refused();
  return {peerIpv4,port,hostname,caBundleDigest,tlsVersion:version,abort:close,
   async readFixedIdentity(database,loginRole,password,timeoutMs,querySignal){
    if(used||closed||signal.aborted||querySignal.aborted||!secure.authorized||secure.destroyed||!role.test(database)||!role.test(loginRole)||
     !(password instanceof Uint8Array)||password.byteLength<1||password.byteLength>4096||
     !Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>B.statementMs||target.expiresAt<=Date.now()||
     Object.keys(process.env).some(k=>/^PG[A-Z0-9_]+$/.test(k)))throw refused();
    used=true;querySignal.addEventListener("abort",close,{once:true});
    let gaveSocket=false,credentialRequested=0,byteCount=0;
    const cap=(b:Buffer)=>{byteCount+=b.length;if(byteCount>64*1024)close();};
    // Attaching a listener while a socket is flowing can consume application
    // data before the driver subscribes. PG direct TLS does not send any
    // application messages until StartupMessage; install meter before handoff.
    secure.prependListener("data",cap);
    let secretText="";
    try{
     // A fresh, exclusive worker is required. Never read libpq URL/user/
     // host/env settings or add automatic pg_type/standby/status queries.
     secretText=new TextDecoder("utf-8",{fatal:true}).decode(password);if(!secretText||secretText.includes("\0"))throw refused();
     const opts:postgres.Options<Record<string,never>>&{socket:()=>TLSSocket}={
      host:peerIpv4,port,user:loginRole,database,ssl:false, // transport is the already-verified TLSSocket, never a plaintext driver dial
      password:()=>{credentialRequested++;if(credentialRequested!==1||closed||signal.aborted||querySignal.aborted||Date.now()>=target.expiresAt){close();return "";}return secretText;},
      socket:()=>{if(gaveSocket||closed||secure.destroyed)throw refused();gaveSocket=true;return secure;},max:1,prepare:false,fetch_types:false,debug:false,connect_timeout:1,
      idle_timeout:1,max_lifetime:1,backoff:false,onnotice:()=>{},onparameter:()=>{},
      connection:{application_name:"zenith_readonly_identity",default_transaction_read_only:true,search_path:"pg_catalog",statement_timeout:timeoutMs,lock_timeout:timeoutMs},
     };
     const sql=postgres(opts);db=sql;
     type Row={database_name:string;effective_role:string;login_role:string;transaction_read_only:string};
     // Closing a socket does not itself guarantee resolution of an outstanding
     // driver Promise. Settle our caller's own deadline even in that case.
     const rows=await new Promise<Row[]>((yes,no)=>{
      const cleanup=()=>{clearTimeout(timer);signal.removeEventListener("abort",stop);querySignal.removeEventListener("abort",stop);};
      const stop=()=>{cleanup();close();no(refused());};
      const timer=setTimeout(stop,Math.max(1,Math.min(timeoutMs,target.expiresAt-Date.now())));
      signal.addEventListener("abort",stop,{once:true});querySignal.addEventListener("abort",stop,{once:true});
      if(signal.aborted||querySignal.aborted||closed){stop();return;}
      sql.unsafe<Row[]>(PG_IDENTITY_SQL).simple().then(r=>{cleanup();yes(r);},()=>{cleanup();no(refused());});
     });
     if(closed||signal.aborted||querySignal.aborted||Date.now()>=target.expiresAt||credentialRequested!==1||rows.length!==1||byteCount>64*1024||rows[0].database_name!==database||
      rows[0].effective_role!==loginRole||rows[0].login_role!==loginRole||rows[0].transaction_read_only!=="on")throw refused();
     return {database:rows[0].database_name,effectiveRole:rows[0].effective_role,loginRole:rows[0].login_role,readOnly:true};
    }catch{throw refused();}
    finally{secretText="";querySignal.removeEventListener("abort",close);secure.removeListener("data",cap);close();}
   },
  };
 }catch{close();throw refused();}
}
