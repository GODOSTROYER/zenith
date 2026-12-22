/** Native binary opt-in only. No existing database/URL/DSN, AWS, Railway, or
 * GitHub connection accepted. Each run owns fresh loopback PG17, CA and role,
 * then destroys everything; product-private endpoint policy is not bypassed.
 */
import {beforeAll,afterAll,describe,it,expect,vi} from "vitest";
import {execFileSync} from "node:child_process";
import {randomBytes} from "node:crypto";
import {mkdtemp,writeFile,readFile,realpath,rm,chmod} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,isAbsolute,resolve,basename,dirname} from "node:path";
import {connect,createServer} from "node:net";
import type {AddressInfo} from "node:net";
import {sha256Hex} from "@/lib/controlplane/digest";
import {establishPg17IdentityChannel} from "@/lib/beta/external-connections/postgres-probe-channel";
import {PG_IDENTITY_SQL} from "@/lib/beta/external-connections/postgres-probe-contract";
const binHint=process.env.ZENITH_EXTERNAL_PG17_TEST_BIN;
const suite=binHint?describe:describe.skip;
suite("verified PostgreSQL17 native identity channel on an owned loopback cluster",()=>{
 const host="db.probe.example.org",ip="127.0.0.1",reader="fixture_reader",secret=randomBytes(32).toString("hex"),adminpw=randomBytes(32).toString("hex");
 let base="",bin="",data="",ctl="",port=0,up=false,ca:Buffer;
 const env=():NodeJS.ProcessEnv=>({NODE_ENV:"test",PATH:bin+":/usr/bin:/bin",HOME:base,LANG:"C",LC_ALL:"C",TZ:"UTC"});
 const cmd=(exe:string,args:string[],add?:{env?:NodeJS.ProcessEnv;input?:string})=>{try{return execFileSync(exe,args,{env:env(),timeout:20000,stdio:"pipe",...add});}catch{throw Error("Disposable native TLS fixture step failed: "+basename(exe));}};
 const cleanup=async()=>{if(up){cmd(ctl,["-D",data,"-m","fast","-w","stop"]);up=false;}if(base&&basename(base).startsWith("zenith-pg17-probe-"))await rm(base,{recursive:true,force:true});};
 beforeAll(async()=>{
  if(process.env.NODE_ENV!=="test"||!binHint||!isAbsolute(binHint)||process.getuid?.()===0)throw Error("Requires opt-in disposable non-root PG17 binaries.");
  bin=await realpath(binHint);ctl=join(bin,"pg_ctl");expect(cmd(join(bin,"postgres"),["--version"]).toString()).toMatch(/PostgreSQL\) 17\./);
  base=await mkdtemp(join(tmpdir(),"zenith-pg17-probe-"));data=join(base,"data");const pwd=join(base,"admin.pw");
  try{
   await writeFile(pwd,adminpw,{mode:0o600});
   const share=resolve(bin,"../../../..","share/postgresql",basename(dirname(bin)));
   cmd(join(bin,"initdb"),["-D",data,"-L",share,"-U","fixture_owner","--encoding=UTF8","--no-locale","--auth-host=scram-sha-256","--auth-local=trust","--pwfile",pwd]);
   await rm(pwd);const root=join(base,"ca.pem"),capriv=join(base,"ca.key"),leaf=join(base,"server.pem"),priv=join(base,"server.key"),csr=join(base,"server.csr"),cfg=join(base,"extensions.txt");
   cmd("/usr/bin/openssl",["req","-x509","-newkey","rsa:2048","-nodes","-sha256","-days","1","-subj","/CN=Disposable Local Probe Test CA","-addext","basicConstraints=critical,CA:TRUE","-addext","keyUsage=critical,keyCertSign,cRLSign","-keyout",capriv,"-out",root]);
   cmd("/usr/bin/openssl",["req","-new","-newkey","rsa:2048","-nodes","-sha256","-subj","/CN="+host,"-keyout",priv,"-out",csr]);
   await writeFile(cfg,"basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:"+host+"\n",{mode:0o600});
   cmd("/usr/bin/openssl",["x509","-req","-sha256","-days","1","-in",csr,"-CA",root,"-CAkey",capriv,"-CAcreateserial","-extfile",cfg,"-out",leaf]);await chmod(priv,0o600);ca=await readFile(root);
   port=await new Promise<number>((yes,no)=>{const srv=createServer();srv.on("error",no);srv.listen(0,ip,()=>{const p=(srv.address() as AddressInfo).port;srv.close(e=>e?no(e):yes(p));});});
   cmd(ctl,["-D",data,"-l",join(base,"pg.log"),"-o",`-h 127.0.0.1 -p ${port} -k '' -c ssl=on -c ssl_cert_file=${leaf} -c ssl_key_file=${priv} -c log_line_prefix=%u: -c max_connections=8 -c shared_buffers=16MB`,"-w","start"]);up=true;
   // Only the test setup provisions a throwaway nonowner reader. Its secret is
   // neither a program argument nor logged; server logs SQL only for the reader.
   cmd(join(bin,"psql"),["-X","-v","ON_ERROR_STOP=1","-f","-"],{env:{...env(),PGHOST:host,PGHOSTADDR:ip,PGPORT:String(port),PGDATABASE:"postgres",PGUSER:"fixture_owner",PGPASSWORD:adminpw,PGSSLMODE:"verify-full",PGSSLNEGOTIATION:"direct",PGSSLROOTCERT:root},
    input:`CREATE ROLE fixture_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '${secret}';\nALTER ROLE fixture_reader SET log_statement='all';\n`});
  }catch(e){await cleanup();throw e;}
 },60000);
 afterAll(cleanup,45000);
 async function open(hostname=host,peer=ip,cert=ca,expected=sha256Hex(cert),expectedPort=port){
  const sock=await new Promise<ReturnType<typeof connect>>((yes,no)=>{const s=connect({host:ip,port});s.once("connect",()=>yes(s));s.once("error",no);});
  return establishPg17IdentityChannel(sock,{peerIpv4:peer,port:expectedPort,hostname,caBundleDigest:expected,caPem:cert,expiresAt:Date.now()+4000},new AbortController().signal);
 }
 it("actually verifies hostname/issuer/ALPN, authenticates SCRAM role, executes exactly one fixed read-only SELECT",async()=>{
  const channel=await open();
  try{
   expect(channel).toMatchObject({peerIpv4:ip,port,hostname:host,caBundleDigest:sha256Hex(ca)});expect(channel.tlsVersion).toMatch(/^TLSv1\.[23]$/);
   const res=await channel.readFixedIdentity("postgres",reader,Buffer.from(secret),1000,new AbortController().signal);
   expect(res).toEqual({database:"postgres",effectiveRole:reader,loginRole:reader,readOnly:true});
   await expect(channel.readFixedIdentity("postgres",reader,Buffer.from(secret),1000,new AbortController().signal)).rejects.toThrow("unavailable");
   const lines=(await readFile(join(base,"pg.log"),"utf8")).split("\n").filter(l=>l.includes("fixture_reader:")&&l.includes("statement: ")).map(l=>l.split("statement: ")[1]);
   expect(lines).toEqual([PG_IDENTITY_SQL]);
  }finally{channel.abort();}
 });
 it("wrong TLS hostname and CA digest are refused before an authenticated channel or password callback exists",async()=>{
  await expect(open("other.probe.example.org")).rejects.toThrow("unavailable");await expect(open(host,ip,ca,"0".repeat(64))).rejects.toThrow("unavailable");
 });
 it("rejects the wrong actual TLS CA and leaves no query path",async()=>{
  const wrong=join(base,"wrong.pem");cmd("/usr/bin/openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=Wrong Local Test CA","-keyout",join(base,"wrong.key"),"-out",wrong]);
  await expect(open(host,ip,await readFile(wrong))).rejects.toThrow("unavailable");
 });
 it("kernel peer substitution is denied before TLS credentials",async()=>{await expect(open(host,"10.1.2.3")).rejects.toThrow("unavailable");await expect(open(host,ip,ca,sha256Hex(ca),port===5432?5433:5432)).rejects.toThrow("unavailable");});
 it("bad password gets only a fixed error; a new user/target is not tried",async()=>{const c=await open();try{await expect(c.readFixedIdentity("postgres",reader,Buffer.from("wrong-private-value"),1000,new AbortController().signal)).rejects.toThrow(/^PostgreSQL identity channel unavailable\.$/);}finally{c.abort();}});
 it("ambient PG settings do not turn into ancillary SQL or another target",async()=>{const c=await open();try{vi.stubEnv("PGTARGETSESSIONATTRS","read-only");await expect(c.readFixedIdentity("postgres",reader,Buffer.from(secret),1000,new AbortController().signal)).rejects.toThrow("unavailable");}finally{vi.unstubAllEnvs();c.abort();}});
});
