import {afterEach,describe,it,expect,vi} from "vitest";
import {randomBytes} from "node:crypto";
import {vaultCipherFromEnv} from "@/lib/secrets";
import {
  createEnvSecretEnvelopeIssuer,ENV_SECRET_CUSTODY_PURPOSE,FRESH_ENV_SECRET_PURPOSE,MAX_ENV_SECRET_BYTES,
  type EnvSecretCustodyLabel,type EnvSecretCustodyPorts,type EnvSecretEnrollmentExpectation,type EnvSecretEnrollmentFacts,type EnvSecretSealedParts,
} from "@/lib/beta/environment-secrets/custody";
import {envSecretEnvelopeBinding} from "@/lib/beta/environment-secrets/identity";
const now=1760000000000;
const id={workspaceId:"studio",projectId:"portfolio",environmentId:"staging",serviceId:"web",key:"DATABASE_URL",
  versionId:"4c30fb5e-187a-4996-a031-168a8efEEb55".toLowerCase(),generation:2};
const request:EnvSecretEnrollmentExpectation={identity:id,declaration:"envslot:v1/portfolio/web/DATABASE_URL",
  authority:{actorId:"alice",mandateVersion:4,recoveryEpoch:3,expectedSlotGeneration:1}};
function fixture(){
  // Existing product primitive with a separate, fresh SYNTHETIC key. No key
  // is loaded from environment/files and no product secret is read.
  const cipher=vaultCipherFromEnv({ZENITH_SECRET_KEY:randomBytes(32).toString("hex")});
  const v=Buffer.from("fixture-only-owned-text");
  let clock=now;const f:EnvSecretEnrollmentFacts={purpose:FRESH_ENV_SECRET_PURPOSE,identity:{...id},...request.authority,
    workspaceRole:"admin",mandate:"active",session:"aal2",origin:"same-origin",validFromMs:now-1000,validUntilMs:now+4000};
  const read=vi.fn(async(_e:EnvSecretEnrollmentExpectation,_signal:AbortSignal):Promise<unknown>=>structuredClone(f));
  const seal=vi.fn(async(l:EnvSecretCustodyLabel,b:Uint8Array,_signal:AbortSignal):Promise<EnvSecretSealedParts|null>=>cipher.seal(l.workspaceId,l.referenceLabel,Buffer.from(b).toString("utf8")));
  const writer=vi.fn(async(_x:EnvSecretSealedParts)=>true);
  const issuer=createEnvSecretEnvelopeIssuer({readEnrollmentAuthority:read,sealFresh:seal,now:()=>clock});
  return {issuer,v,read,seal,writer,cipher,f,setClock:(x:number)=>{clock=x;},issue:()=>issuer.issueFreshEnvSecretEnvelope({...request,bytes:v})};
}
afterEach(()=>vi.useRealTimers());
describe("isolated, once-only fresh environment-secret enrollment boundary",()=>{
  it("uses the exact authenticated version labels; no caller plaintext/handles in the return value",async()=>{
    const x=fixture(),h=await x.issue();expect(h).not.toBeNull();expect(JSON.stringify(h)).toBe("{}");
    expect(Object.keys(h!)).toEqual([]);expect(x.read).toHaveBeenCalledTimes(2);
    const b=envSecretEnvelopeBinding(id)!;expect(x.seal.mock.calls[0][0]).toEqual({purpose:ENV_SECRET_CUSTODY_PURPOSE,...b});
    expect(x.seal.mock.calls[0][1]).toEqual(Buffer.alloc(x.v.length));expect(x.v.toString()).toBe("fixture-only-owned-text");
    expect(await x.issuer.consumeFreshEnvSecretEnvelope(h,request,x.writer)).toBe(true);
    expect(x.read).toHaveBeenCalledTimes(3);const box=x.writer.mock.calls[0][0];
    expect(Object.keys(box).sort()).toEqual(["authTag","ciphertext","iv"]);expect(Object.isFrozen(box)).toBe(true);expect(JSON.stringify(box)).not.toContain(x.v.toString());
    expect(x.cipher.open(b.workspaceId,b.referenceLabel,box).value).toBe(x.v.toString());
    for(const other of [{...id,environmentId:"production"},{...id,workspaceId:"other"},{...id,generation:3},{...id,versionId:"87164e2e-b6e1-4c27-81c1-954d94e1bc66"}]){
      const wrong=envSecretEnvelopeBinding(other)!;expect(()=>x.cipher.open(wrong.workspaceId,wrong.referenceLabel,box)).toThrow();
    }
    expect(await x.issuer.consumeFreshEnvSecretEnvelope(h,request,x.writer)).toBe(false);expect(x.writer).toHaveBeenCalledTimes(1);
  });
  it.each(["workspaceRole","mandate","session","origin","purpose","actorId","mandateVersion","recoveryEpoch","expectedSlotGeneration"] as const)(
    "an inconsistent or withdrawn independent %s record cannot authorize enrollment",async k=>{
      const x=fixture();x.read.mockResolvedValue({...x.f,[k]:k==="workspaceRole"?"editor":"different"});
      expect(await x.issue()).toBeNull();expect(x.seal).not.toHaveBeenCalled();expect(x.writer).not.toHaveBeenCalled();
  });
  it.each(["workspaceId","projectId","environmentId","serviceId","key","versionId","generation"] as const)(
    "matches independently allocated %s before any sealing",async field=>{
      const x=fixture();x.read.mockResolvedValue({...x.f,identity:{...id,[field]:"other"}});
      expect(await x.issue()).toBeNull();expect(x.seal).not.toHaveBeenCalled();
  });
  it("refuses legacy, raw physical ref, non-CAS generation, alleged bytes from another ref or stored ciphertext",async()=>{
    const x=fixture();
    for(const inputs of [
      {...request,declaration:"vault:portfolio/web/DATABASE_URL",bytes:x.v},
      {...request,declaration:"vault-env:v1/portfolio/staging/web/DATABASE_URL",bytes:x.v},
      {...request,identity:{...id,generation:1},bytes:x.v},
      {...request,bytes:x.v,copyFrom:"vault:portfolio/web/DATABASE_URL"},
      {...request,bytes:x.v,previousRow:{ciphertext:"base64"}},
      {...request,sealed:{iv:"x",authTag:"x",ciphertext:"private"}},
      {...request,bytes:"do-not-echo"},{...request,bytes:new Uint8Array(0)},
      {...request,bytes:new Uint8Array(MAX_ENV_SECRET_BYTES+1)},{...request,bytes:Uint8Array.of(0xc3,0x28)},
      {...request,bytes:Uint8Array.of(0)}, {...request,bytes:new Uint8Array(new SharedArrayBuffer(8))}
    ])expect(await x.issuer.issueFreshEnvSecretEnvelope(inputs)).toBeNull();
    expect(x.read).not.toHaveBeenCalled();expect(x.seal).not.toHaveBeenCalled();
  });
  it("does not claim proof of prior caller ownership or automatically migrate equal values",async()=>{
    const x=fixture();const a=await x.issue(),b=await x.issue();expect(a).not.toBe(b);
    // An issuer is not a durable allocator. Only SQL CAS may allow one version
    // from competing enrollments. Distinct handles do not prove distinct DB rows.
    expect(JSON.stringify([a,b])).toBe("[{},{}]");expect(x.writer).not.toHaveBeenCalled();
  });
  it("captures the trusted reader and sealer at assembly; mutation of the dependency bag cannot substitute either",async()=>{
    const x=fixture();const deny=vi.fn(async()=>null),unexpected=vi.fn(async()=>null);
    const ports:EnvSecretCustodyPorts={readEnrollmentAuthority:x.read,sealFresh:x.seal,now:()=>now};
    const issuer=createEnvSecretEnvelopeIssuer(ports);ports.readEnrollmentAuthority=deny;ports.sealFresh=unexpected;
    expect(await issuer.issueFreshEnvSecretEnvelope({...request,bytes:x.v})).not.toBeNull();
    expect(deny).not.toHaveBeenCalled();expect(unexpected).not.toHaveBeenCalled();
  });
  it("cannot use a serialized, fabricated or other issuer handle; it cannot change the expected scope or actor",async()=>{
    const x=fixture(),y=fixture(),h=await x.issue();
    expect(await x.issuer.consumeFreshEnvSecretEnvelope(JSON.parse(JSON.stringify(h)),request,x.writer)).toBe(false);
    expect(await x.issuer.consumeFreshEnvSecretEnvelope(Object.freeze({}),request,x.writer)).toBe(false);
    expect(await y.issuer.consumeFreshEnvSecretEnvelope(h,request,y.writer)).toBe(false);
    expect(await x.issuer.consumeFreshEnvSecretEnvelope(h,{...request,authority:{...request.authority,actorId:"bob"}},x.writer)).toBe(false);
    expect(await x.issuer.consumeFreshEnvSecretEnvelope(h,request,x.writer)).toBe(false);
    const second=await x.issue();expect(await x.issuer.consumeFreshEnvSecretEnvelope(second,{...request,identity:{...id,environmentId:"production"}},x.writer)).toBe(false);
    expect(x.writer).not.toHaveBeenCalled();expect(y.writer).not.toHaveBeenCalled();
  });
  it("refuses a mandate/epoch change after sealing or before acceptance",async()=>{
    const x=fixture();x.read.mockResolvedValueOnce(x.f).mockResolvedValueOnce({...x.f,recoveryEpoch:4});
    expect(await x.issue()).toBeNull();expect(x.seal).toHaveBeenCalledTimes(1);expect(x.seal.mock.calls[0][1].every(n=>n===0)).toBe(true);
    const h=await x.issue();x.read.mockResolvedValue({...x.f,mandateVersion:5});
    expect(await x.issuer.consumeFreshEnvSecretEnvelope(h,request,x.writer)).toBe(false);expect(x.writer).not.toHaveBeenCalled();
  });
  it("rejects expired, future, overlong or uncertain native evidence and never extends original deadline",async()=>{
    const x=fixture();
    for(const t of [{validUntilMs:now},{validFromMs:now+1},{validFromMs:now-120000},{validUntilMs:Infinity}]) {
      x.read.mockResolvedValueOnce({...x.f,...t});expect(await x.issue()).toBeNull();
    }
    const h=await x.issue();x.setClock(now+4000);x.read.mockResolvedValue({...x.f,validUntilMs:now+60000});
    expect(await x.issuer.consumeFreshEnvSecretEnvelope(h,request,x.writer)).toBe(false);
    const y=fixture(),j=await y.issue();y.setClock(now-1);expect(await y.issuer.consumeFreshEnvSecretEnvelope(j,request,y.writer)).toBe(false);
  });
  it("concurrent consumption is one-shot; a lost acknowledgment is unconfirmed, not a retry",async()=>{
    const x=fixture(),h=await x.issue();let release!:(ok:boolean)=>void;
    const apply=vi.fn(()=>new Promise<boolean>(r=>{release=r;}));
    const first=x.issuer.consumeFreshEnvSecretEnvelope(h,request,apply);
    expect(await x.issuer.consumeFreshEnvSecretEnvelope(h,request,x.writer)).toBe(false);
    await vi.waitFor(()=>expect(apply).toHaveBeenCalledTimes(1));release(false);expect(await first).toBe(false);
    expect(await x.issuer.consumeFreshEnvSecretEnvelope(h,request,x.writer)).toBe(false);
  });
  it("a positive writer return after the original deadline is unconfirmed, not authority to repeat",async()=>{
    const x=fixture(),h=await x.issue();const persisted=vi.fn(async()=>{x.setClock(now+4000);return true;});
    expect(await x.issuer.consumeFreshEnvSecretEnvelope(h,request,persisted)).toBe(false);
    expect(persisted).toHaveBeenCalledTimes(1);expect(await x.issuer.consumeFreshEnvSecretEnvelope(h,request,x.writer)).toBe(false);
  });
  it("no raw sealer error, submitted text, invalid sealed fields or database message escapes",async()=>{
    const x=fixture();x.seal.mockRejectedValueOnce(new Error(x.v.toString()));expect(await x.issue()).toBeNull();
    x.seal.mockResolvedValueOnce({iv:"A",authTag:"B",ciphertext:x.v.toString()});expect(await x.issue()).toBeNull();
    x.read.mockRejectedValueOnce(new Error(x.v.toString()));expect(await x.issue()).toBeNull();
    const h=await x.issue();expect(await x.issuer.consumeFreshEnvSecretEnvelope(h,request,()=>{throw Error(x.v.toString());})).toBe(false);
  });
  it("a stalled custodian does not retain the helper's readable input, publish a handle or trigger another seal",async()=>{
    vi.useFakeTimers();const x=fixture();let signal:AbortSignal|undefined,copy:Uint8Array|undefined;
    x.seal.mockImplementationOnce((_l,b,s)=>{signal=s;copy=b;return new Promise(()=>{});});
    const pending=x.issue();await vi.advanceTimersByTimeAsync(3100);
    expect(await pending).toBeNull();expect(signal?.aborted).toBe(true);expect(copy?.every(n=>n===0)).toBe(true);
    expect(x.seal).toHaveBeenCalledTimes(1);expect(x.writer).not.toHaveBeenCalled();
  });
});
