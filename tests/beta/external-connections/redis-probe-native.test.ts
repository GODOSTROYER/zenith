import {beforeAll,afterAll,describe,expect,it} from "vitest";
import {sha256Hex} from "@/lib/controlplane/digest";
import {establishCacheIdentityChannel} from "@/lib/beta/external-connections/redis-probe-channel";
import {disposableCache} from "./redis-probe-native.fixture";
const stage=process.env.ZENITH_CACHE_NATIVE_TEST_STAGE;
for(const engine of ["redis","valkey"] as const)(stage&&process.env.ZENITH_CACHE_NATIVE_TEST_ENGINE===engine?describe:describe.skip)(`real ${engine} on disposable authenticated TLS loopback`,()=>{
 let f:Awaited<ReturnType<typeof disposableCache>>;
 beforeAll(async()=>{f=await disposableCache(engine,stage!);},60000);
 afterAll(async()=>{if(f)await f.cleanup();},15000);
 function open(o:Partial<{hostname:string;caPem:Buffer;caDigest:string;peerIp:string;port:number}>={}){
  const target={hostname:f.hostname,caPem:f.ca,caDigest:sha256Hex(o.caPem??f.ca),peerIp:f.ip,port:f.port,expiresAt:Date.now()+4000,...o};
  return f.socket().then(s=>establishCacheIdentityChannel(s,target,f.driver,new AbortController().signal));
 }
 it("does exactly one named AUTH, one PING, one ACL WHOAMI; no startup commands, sampled keys or writes",async()=>{
  const boundary=Math.max(-1,...(await f.commandNames()).map(x=>x.id));const before=await f.stats(),c=await open();try{const r=await c.readFixed(f.user,f.password,new AbortController().signal);expect(r).toEqual({ping:"PONG",authenticatedAs:f.user});
   const after=await f.stats(),delta=Object.fromEntries([...new Set([...Object.keys(before),...Object.keys(after)])].filter(k=>k!=="info"&&(after[k]??0)!==(before[k]??0)).map(k=>[k,(after[k]??0)-(before[k]??0)]));
   expect(delta).toEqual({auth:1,ping:1,"acl|whoami":1});expect((after.info??0)-(before.info??0)).toBe(1);
   const trace=(await f.commandNames()).filter(x=>x.id>boundary&&x.name!=="INFO"&&x.name!=="SLOWLOG").map(x=>x.name);
   expect(trace).toEqual(["AUTH","PING","ACL WHOAMI"]);
   await expect(c.readFixed(f.user,f.password,new AbortController().signal)).rejects.toThrow("unavailable");
  }finally{c.abort();}
 });
 it("refuses the wrong certificate hostname or CA before any AUTH",async()=>{const b=await f.stats();await expect(open({hostname:"other.probe.example.org"})).rejects.toThrow("unavailable");await expect(open({caPem:f.wrongCa})).rejects.toThrow("unavailable");
  await expect(open({caDigest:"a".repeat(64)})).rejects.toThrow("unavailable");const a=await f.stats();expect(a.auth).toBe(b.auth);expect(a.ping).toBe(b.ping);});
 it("refuses a different kernel address or port before TLS",async()=>{const b=await f.stats();await expect(open({peerIp:"10.1.2.3"})).rejects.toThrow("unavailable");await expect(open({port:f.port===6379?6380:6379})).rejects.toThrow("unavailable");const a=await f.stats();expect(a.auth).toBe(b.auth);});
 it("a wrong version/password or wrong named ACL user cannot return PONG or identity",async()=>{
  const b=await f.stats();for(const [u,p] of [[f.user,Buffer.from("not-the-password")],["unapproved_user",f.password]] as const){const c=await open();try{await expect(c.readFixed(u,p,new AbortController().signal)).rejects.toThrow(/^Cache identity channel unavailable\.$/);}finally{c.abort();}}
  const a=await f.stats();expect(a.ping).toBe(b.ping);expect(a["acl|whoami"]).toBe(b["acl|whoami"]);expect((a.auth??0)-(b.auth??0)).toBe(2);
 });
 it("never asks the server to authorize a default/unnamed identity",async()=>{const b=await f.stats(),c=await open();try{await expect(c.readFixed("default",f.password,new AbortController().signal)).rejects.toThrow("unavailable");}finally{c.abort();}expect((await f.stats()).auth).toBe(b.auth);});
});
