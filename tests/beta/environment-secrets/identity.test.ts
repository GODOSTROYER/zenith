import {describe,it,expect} from "vitest";
import {
  bindEnvSecretVersion,envSecretEnvelopeBinding,formatEnvPhysicalRef,formatEnvSlot,parseEnvSecretScope,parseEnvSecretVersionIdentity,
  parseEnvSlot,validEnvSecretGeneration,validEnvSecretVersionId,
} from "@/lib/beta/environment-secrets/identity";
const scope={workspaceId:"studio",projectId:"portfolio",environmentId:"staging",serviceId:"web-v2"};
const slot={projectId:scope.projectId,serviceId:scope.serviceId,key:"DATABASE_URL"};
const declaration="envslot:v1/portfolio/web-v2/DATABASE_URL";
const ver={versionId:"0cd20899-57fd-4c98-9736-0800384de704",generation:7};
const v={...scope,key:slot.key,...ver};
describe("environment secret names only; no secret, DB or provider",()=>{
  it("names an unresolvable project requirement without binding any environment or workspace",()=>{
    expect(formatEnvSlot(slot)).toBe(declaration);expect(parseEnvSlot(declaration)).toEqual(slot);
    expect(Object.isFrozen(parseEnvSlot(declaration))).toBe(true);
    expect(formatEnvSlot({...slot,environmentId:"production"})).toBeNull();
    expect(formatEnvSlot({...slot,workspaceId:"studio"})).toBeNull();
  });
  it("binds two real names from the same revision only when supplied exact independently established scope",()=>{
    expect(bindEnvSecretVersion(scope,declaration,ver)).toEqual(v);
    expect(formatEnvPhysicalRef(v)).toBe("vault-env:v1/portfolio/staging/web-v2/DATABASE_URL");
    expect(envSecretEnvelopeBinding(v)).toEqual({workspaceId:scope.workspaceId,referenceLabel:`vault-env:v1/portfolio/staging/web-v2/DATABASE_URL/versions/${ver.versionId}/generations/7`});
    const other={...scope,environmentId:"production"};
    expect(bindEnvSecretVersion(other,declaration,ver)).toEqual({...v,environmentId:"production"});
    expect(envSecretEnvelopeBinding({...v,environmentId:"production"})).not.toEqual(envSecretEnvelopeBinding(v));
    expect(envSecretEnvelopeBinding({...v,workspaceId:"foreign"})).not.toEqual(envSecretEnvelopeBinding(v));
    expect(bindEnvSecretVersion({...scope,projectId:"other"},declaration,ver)).toBeNull();
    expect(bindEnvSecretVersion({...scope,serviceId:"worker"},declaration,ver)).toBeNull();
    expect(formatEnvPhysicalRef({...scope,key:slot.key})).toBeNull();
  });
  it("has unique binding labels on every identifying coordinate, including a recreated version",()=>{
    const variants=[v,...["workspaceId","projectId","environmentId","serviceId"].map(k=>({...v,[k]:"other"})),
      {...v,key:"POSTGRES_URL"},{...v,versionId:"32f86d81-c14f-464f-af53-e3aaaf2f97ce"},{...v,generation:8}];
    const labels=variants.map(x=>JSON.stringify(envSecretEnvelopeBinding(x)));
    expect(labels.every(x=>x!=="null")).toBe(true);expect(new Set(labels).size).toBe(variants.length);
  });
  it("retains exact case and canonical max IDs/keys with no truncation",()=>{
    const max={projectId:"p".repeat(140),serviceId:"W".repeat(140),key:"A".repeat(63)};
    const formatted=formatEnvSlot(max);expect(formatted?.length).toBe(356);
    expect(parseEnvSlot(formatted)).toEqual(max);expect(formatEnvSlot({...max,serviceId:max.serviceId+"x"})).toBeNull();
    expect(formatEnvSlot({...max,key:max.key+"Z"})).toBeNull();
  });
  it.each(["vault:DATABASE_URL","vault:portfolio/web-v2/DATABASE_URL","vault:generated/staging/db/database/password",
    "vault-env:v1/portfolio/staging/web-v2/DATABASE_URL",declaration+"/",declaration+"\n",declaration+"?x=1",declaration+"#secret",
    "envslot:v1//web-v2/DATABASE_URL","envslot:v1/../web-v2/DATABASE_URL","envslot:v1/p/./DATABASE_URL",
    "envslot:v1/port%2Ffolio/web/DATABASE_URL","envslot:v1/p/web%252Fv2/DATABASE_URL",
    "envslot:v1/p\\e/web/DATABASE_URL","envslot:v1/p/web/DB\u0000URL","envslot:v1/p/web/ＳＱＬ","envslot:v1/p/web/DB URL",
    "envslot:v1/p/constructor/KEY","envslot:v1/prototype/web/KEY","envslot:v1/p/web/__PROTO__",
    "envslot:v1/p/web/PATH","envslot:v1/p/web/AWS_SECRET_ACCESS_KEY","envslot:v1/p/web/SUPABASE_SERVICE_ROLE_KEY",
    "envslot:v2/p/web/DATABASE_URL","rediss://example.invalid/secret"])("rejects ambiguous/legacy/physical declaration %#: no fallback",bad=>{
    expect(parseEnvSlot(bad)).toBeNull();expect(bindEnvSecretVersion(scope,bad,ver)).toBeNull();
  });
  it.each([0,-0,-1,1.5,NaN,Infinity,2_147_483_648,"7",7n])("rejects non-canonical generation %#",val=>{
    expect(validEnvSecretGeneration(val)).toBe(false);expect(parseEnvSecretVersionIdentity({...v,generation:val})).toBeNull();
  });
  it("never infers UUID freshness from numeric versions, whitespace or another UUID version",()=>{
    for(const x of [1,ver.versionId.toUpperCase(),ver.versionId+"\n",ver.versionId.replace("-4c98","-7c98"),ver.versionId.replace("-9736","-0736"),"00000000-0000-0000-0000-000000000000"])
      expect(validEnvSecretVersionId(x)).toBe(false);
    expect(validEnvSecretGeneration(2_147_483_647)).toBe(true);
    expect(validEnvSecretGeneration(0,true)).toBe(true);expect(validEnvSecretGeneration(-0,true)).toBe(false);
  });
  it("never coerces or reads an accessor for a required field; rejects unknown, inherited or non-enumerable data",()=>{
    let read=0;const tapped={...v};Object.defineProperty(tapped,"key",{enumerable:true,get(){read++;throw Error("private");}});
    expect(parseEnvSecretVersionIdentity(tapped)).toBeNull();expect(read).toBe(0);
    expect(parseEnvSecretScope(Object.create(scope))).toBeNull();
    expect(parseEnvSecretScope({...scope,[Symbol("x")]:true})).toBeNull();
    expect(parseEnvSecretScope({...scope,actorRole:"admin"})).toBeNull();
    expect(parseEnvSecretScope(Object.defineProperty({...scope},"workspaceId",{value:scope.workspaceId,enumerable:false}))).toBeNull();
    expect(parseEnvSecretScope(new Proxy({},{ownKeys(){throw Error("private");}}))).toBeNull();
    const copy=parseEnvSecretVersionIdentity(v);expect(Object.isFrozen(copy)).toBe(true);
  });
});
