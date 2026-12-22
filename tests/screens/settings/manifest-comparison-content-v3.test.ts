import { describe, expect, it } from "vitest";
import { emptyManifest, type EnvVar, type Service } from "@/lib/domain/types";
import { isManifestConfigKey, serviceConfigComparison as compare } from "@/lib/view/service-config-comparison";
import { previewEnvKeys } from "@/lib/view/service-env-preview";

const state = { projectId: "p", deployedRevisionId: "r" };
const node = (env: EnvVar[], id = "site"): Service => ({ id, env, name: "site", kind: "web", source: { type: "image", image: "example.invalid/synthetic" }, size: "small", replicas: 1, ownership: "managed" });
const recorded = (services: Service[]) => ({ id: "r", projectId: "p", number: 7, manifest: { ...emptyManifest(), services } });

describe("names-only service revision evidence", () => {
  it("can name a removed reference and distinguish type changes from updates within a type", () => {
    const changed = compare("p", state, node([{key:"MODE",secretRef:"vault:after-private"}, {key:"PORT",value:"8080"}]),
      recorded([node([{key:"MODE",value:"old-private"}, {key:"PORT",value:"9099"}, {key:"TOKEN",secretRef:"vault:old-private"}]),
        node([{key:"SIBLING",value:"never"}], "worker")]));
    expect(changed).toEqual({kind:"compared",number:7,added:0,changed:2,removed:1,omitted:0,changes:[
      {key:"MODE",operation:"changed",before:"variable",after:"secret-reference"},
      {key:"PORT",operation:"changed",before:"variable",after:"variable"},
      {key:"TOKEN",operation:"removed",before:"secret-reference"},
    ]});
    expect(JSON.stringify(changed)).not.toMatch(/private|8080|9099|vault:|SIBLING|worker/);
  });
  it("an empty literal is a real entry; unchanged references don't claim the secret store or a running service is equal", () => {
    const env = [{key:"EMPTY",value:""}, {key:"TOKEN",secretRef:"vault:same"}];
    expect(compare("p",state,node(env),recorded([node(env)]))).toEqual({kind:"compared",number:7,added:0,changed:0,removed:0,changes:[],omitted:0});
  });
  it("withholds names/counts for malformed, colliding or wrong-scope inputs, even when the written key looks like a credential", () => {
    for (const env of [
      [{key:"MODE",value:"literal",secretRef:"vault:private"}], [{key:"MODE"}], [{key:"MODE",secretRef:" "}],
      [{key:"MODE",value:"x"},{key:"MODE",secretRef:"vault:private"}],
      [{key:"break\nlocation",value:"x"}], [{key:"AKIA" + "A".repeat(16),value:"x"}],
    ]) {
      expect(compare("p",state,node(env),recorded([node([])]))).toEqual({kind:"unavailable",reason:"conflicting-entries"});
      expect(compare("p",state,node([]),recorded([node(env)]))).toEqual({kind:"unavailable",reason:"conflicting-entries"});
    }
    expect(compare("p",state,node([]),recorded([node([]),node([])]))).toEqual({kind:"unavailable",reason:"invalid-snapshot"});
    expect(compare("p",state,node([]),{...recorded([node([])]),number:-1})).toEqual({kind:"unavailable",reason:"invalid-snapshot"});
    expect(compare("p",{...state,projectId:"foreign"},node([]),recorded([node([])]))).toEqual({kind:"unknown-environment"});
  });
  it("discloses an explicit bounded list without undercounting and sorts identifiers deterministically", () => {
    const many=Array.from({length:1002},(_,i)=>({key:`CONF_${String(i).padStart(4,"0")}`,value:"local-fixture"}));
    const result=compare("p",state,node([...many].reverse()),recorded([node([])]));
    expect(result.kind).toBe("compared"); if(result.kind!=="compared") return;
    expect(result.added).toBe(1002); expect(result.changes).toHaveLength(1000);expect(result.omitted).toBe(2);
    expect(result.changes[0]?.key).toBe("CONF_0000");expect(result.changes.at(-1)?.key).toBe("CONF_0999");
  });
  it("accepts normal identifiers naming credentials, not recognizable credential values or locators disguised as keys", () => {
    for (const key of ["API_KEY","GITHUB_TOKEN","AWS_ACCESS_KEY_ID","_xyz","programSetting2"]) expect(isManifestConfigKey(key)).toBe(true);
    for (const key of ["http://invalid", "foo-bar", " key", "A".repeat(129), "ghp_"+"A".repeat(25), "github_pat_"+"b".repeat(30), "sk_live_"+"a".repeat(26), "sb_secret_"+"a".repeat(24), "a1b2c3d4".repeat(8)]) expect(isManifestConfigKey(key)).toBe(false);
  });
});

describe("local .env key-only parser", () => {
  it("never interprets lines inside quoted values or continuations as separately printable key names", () => {
    const input = ['TOKEN="one','INNER_SECRET_SHOULD_NOT_SHOW=anything','three"','LOG_LEVEL=info','MODE=hidden\\','NESTED=continued','export TZ=utc','LOG_LEVEL=warn'].join("\n");
    expect(previewEnvKeys(input)).toEqual({keys:["TOKEN","LOG_LEVEL","MODE","TZ"],unrecognised:0,duplicates:1});
  });
  it("also suppresses multiline bodies when their initial assignment used an invalid key", () => {
    const input = ["bad-name='first", "DO_NOT_LIST=inside", "end'", "PORT=8080"].join("\n");
    expect(previewEnvKeys(input)).toEqual({keys:["PORT"],unrecognised:1,duplicates:0});
  });
  it("ignores malformed names and whole token-shaped names without including malformed text in results", () => {
    const input = ["ghp_"+"A".repeat(24)+"=x", "invalid-name=not-safe","API_KEY=kept-private","bad","EMPTY=","# ignored","AWS_ACCESS_KEY_ID=private"].join("\r\n");
    expect(previewEnvKeys(input)).toEqual({keys:["API_KEY","EMPTY","AWS_ACCESS_KEY_ID"],unrecognised:3,duplicates:0});
  });
});
