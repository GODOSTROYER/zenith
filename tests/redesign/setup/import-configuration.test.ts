import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { githubImportIdentity } from "@/lib/sources/github/import-identity";
import { importConfiguration, draftImportServiceId } from "@/lib/view/import-configuration";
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
  it("compares names including injected bindings but never emits values or secret references", () => {
    const rows = importConfiguration(names(["APP_HOST","OPTIONS","API_TOKEN","PLAIN_TOKEN","DB_URL","SIBLING"]), "", manifest, "exact");
    expect(rows.map(r => r.status)).toEqual(["Value staged","Empty draft value","Secret reference staged","Use a secret reference","Binding staged","Not in service draft"]);
    expect(JSON.stringify(rows)).not.toContain("private-");
  });
  it("distinguishes a new service, another app folder, an unverified draft and an unread manifest", () => {
    const vars = names(["EXAMPLE"]);
    expect(importConfiguration(vars,"",manifest,"new")[0].status).toBe("Not in service draft");
    expect(importConfiguration(vars,"api",manifest,"new")[0].status).toBe("Not checked");
    expect(importConfiguration(vars,undefined,manifest,"new")[0].status).toBe("Not checked");
    expect(importConfiguration(vars,"",manifest,undefined)[0].status).toBe("Not checked");
    expect(importConfiguration(vars,"",undefined,"exact")[0].status).toBe("Not checked");
    expect(importConfiguration(names(["EXAMPLE=secret-value"]),"",manifest,"exact")).toEqual([]);
  });
});
