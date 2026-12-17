import { describe, expect, it } from "vitest";
import { findRestoreTarget, restoreSentence } from "@/lib/view/plan-release-drift";
import { manifestToYaml, fieldValueText } from "@/lib/view/plan-release-manifest";
import { fieldText } from "@/lib/view/plan-release-readiness";
import { valueText } from "@/lib/view/plan-release-plan";
import { reviewValue } from "@/lib/view/plan-release-redaction";
import type { DriftItem } from "@/lib/drift";
import type { ManifestGraph } from "@/lib/view/manifest-shape";

describe("read-only release previews", () => {
  it("masks inline environment/config values and URL userinfo without changing the source or hiding reference names", () => {
    const manifest = { services:[{ id:"svc", env:[{key:"API_TOKEN",value:"example-inline-only"},{key:"APP_ENV",value:"demo"},{key:"OWNER_TOKEN",secretRef:"vault:owner"}],source:{type:"git",repo:"https://fake-user:mock-pass@unit.example/repo"}}],
      resources:[{id:"db",config:{nested:{password:"example-db-only"},size:3}}], routes:[], bindings:[] } as unknown as ManifestGraph;
    const before=JSON.stringify(manifest);
    const output=manifestToYaml(manifest);
    for(const marker of ["example-inline-only","example-db-only","mock-pass"]) expect(output).not.toContain(marker);
    for(const safe of ["API_TOKEN","demo","vault:owner","https://unit.example/repo","[redacted]"]) expect(output).toContain(safe);
    expect(JSON.stringify(manifest)).toEqual(before);
    expect(fieldText({dbPassword:"mock-value"})).not.toContain("mock-value");
    expect(fieldValueText("mock-value","config:api_key")).toBe("[redacted]");
    expect(valueText("value","env:ACCESS_TOKEN")).toBe("[redacted]");
    expect(reviewValue({key:"OPENAI_TOKEN",value:"abc",secretRef:"vault:key"})).toMatchObject({secretRef:"vault:key",value:"[redacted]"});
  });
  it("a review and the drift summary never repeat a hidden before or after value", () => {
    const raw:DriftItem={kind:"changed",nodeId:"svc",nodeName:"Demo",nodeKind:"web",severity:"medium",detail:"previous mock-a now mock-b",
      fields:[{field:"env:API_TOKEN",expected:"mock-a",observed:"mock-b"}]};
    const review=findRestoreTarget({items:[raw]},"svc","env:API_TOKEN")!;
    const visible=JSON.stringify(review)+restoreSentence(review);
    expect(visible).not.toContain("mock-a");expect(visible).not.toContain("mock-b");
    expect(visible).toContain("[redacted]");expect(raw.fields![0].expected).toBe("mock-a");
  });
});
