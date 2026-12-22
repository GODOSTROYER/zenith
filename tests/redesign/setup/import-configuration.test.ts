import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { githubImportIdentity } from "@/lib/sources/github/import-identity";
import { projectImportConfiguration, configurationSummary, draftImportServiceId } from "@/lib/view/import-configuration";
import { Manifest } from "@/lib/domain/types";
import type { SourcePlanEnvVar } from "@/lib/analysis/summary";

const names = (keys: string[], root = ""): SourcePlanEnvVar[] => keys.map(name => ({ name, roots: [root], classification: name.endsWith("TOKEN") ? "secret" : "config" }));
const manifest = Manifest.parse({ version: 1, services: [
  { id: "exact", name: "web", kind: "web", source: { type: "image", image: "demo" }, env: [
    { key: "APP_HOST", value: "private-value" }, { key: "OPTIONS", value: "" },
    { key: "API_TOKEN", secretRef: "vault:private-ref" }, { key: "PLAIN_TOKEN", value: "private-value" },
  ]},
  { id: "other", name: "admin", kind: "web", source: { type: "image", image: "demo" }, env: [{ key: "SIBLING", value: "private-value" }] },
], resources: [{ id: "db", name: "db", kind: "postgres", config: {} }],
bindings: [{ id: "web-db", from: "exact", to: "db", capability: "sql" }] });

describe("source inspection vs a single service draft", () => {
  it("looks up the same service as the server, separating branch, folder, binding and project", async () => {
    const service = (p: string, g: string, b: string, r: string) => draftImportServiceId(githubImportIdentity(p,g,b,r));
    const id = await service("p","g","trunk","");
    expect(id).toBe("git-"+createHash("sha256").update('["p","g","trunk",""]').digest("hex").slice(0,32));
    for (const other of [service("q","g","trunk",""), service("p","h","trunk",""), service("p","g","main",""), service("p","g","trunk","app")])
      expect(await other).not.toBe(id);
  });
  it("compares only detected names, including injected names, with separate actionable counts", () => {
    const projection = projectImportConfiguration(names(["APP_HOST","OPTIONS","API_TOKEN","PLAIN_TOKEN","DB_URL","SIBLING"]), "", manifest, "exact");
    expect(Object.fromEntries(projection.rows.map(r=>[r.name,r.status]))).toEqual({
      APP_HOST: "Value staged", OPTIONS: "Empty draft value", API_TOKEN: "Secret reference staged",
      PLAIN_TOKEN: "Use a secret reference", DB_URL: "Binding staged", SIBLING: "Not staged"
    });
    expect(projection.serviceId).toBe("exact");expect(configurationSummary(projection)).toContain("2 need attention");
    expect(configurationSummary(projection)).toContain("1 not staged");expect(configurationSummary(projection)).toContain("3 staged");
    expect(JSON.stringify(projection)).not.toContain("private-");
  });
  it("distinguishes an unstaged service, wrong source root and an unverified comparison", () => {
    const vars = names(["EXAMPLE"]);
    expect(projectImportConfiguration(vars,"",manifest,"new").rows[0].status).toBe("Not staged");
    expect(projectImportConfiguration(vars,"",manifest,"new").serviceId).toBeUndefined();
    expect(projectImportConfiguration(vars,"api",manifest,"new").rows[0].status).toBe("Other app");
    expect(projectImportConfiguration(vars,undefined,manifest,"new").rows[0].status).toBe("Not checked");
    expect(projectImportConfiguration(vars,"",manifest,undefined).rows[0].status).toBe("Not checked");
    expect(projectImportConfiguration(vars,"",undefined,"exact").rows[0].status).toBe("Not checked");
    expect(projectImportConfiguration(names(["EXAMPLE=never-output"]),"",manifest,"exact").rows).toEqual([]);
  });
  it("detects manual + injected collision, deduplicates names by root and never reveals competing contents", () => {
    const m=structuredClone(manifest);
    m.services[0].env.push({key:"DB_URL",secretRef:"vault:never-output"},{key:"OPTIONS",value:"never-output"});
    const vars=[...names(["DB_URL","OPTIONS"]),...names(["DB_URL"],"docs")];
    const proj=projectImportConfiguration(vars,"",m,"exact");
    expect(proj.rows.map(r=>r.status)).toEqual(["Conflicting sources","Conflicting sources"]);
    expect(configurationSummary(proj)).toBe("2 need attention");
    expect(JSON.stringify(proj)).not.toMatch(/never-output|private-/);
  });
});
