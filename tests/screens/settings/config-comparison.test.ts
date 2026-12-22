import { describe, expect, it } from "vitest";
import { emptyManifest, type Revision, type EnvVar, type Service } from "@/lib/domain/types";
import { serviceConfigComparison as compare } from "@/lib/view/service-config-comparison";

const project = "p";
const env = { projectId: project, deployedRevisionId: "r" };
const svc = (env: EnvVar[], id = "api"): Service => ({
  id, name: "api", kind: "web", source: { type: "image", image: "example.invalid/api" },
  size: "small", replicas: 1, ownership: "managed", env,
});
const revision = (services: Service[]): Pick<Revision, "id" | "projectId" | "number" | "manifest"> =>
  ({ id: "r", projectId: project, number: 7, manifest: { ...emptyManifest(), services } });

describe("service configuration compared against the environment's exact recorded revision", () => {
  it("compares by key, including removed keys and changed secret references, not order", () => {
    const prev = revision([svc([{ key: "V", value: "before-only" }, { key: "Z", value: "0" }, { key: "S", secretRef: "vault:old" }])]);
    const result = compare(project, env, svc([{ key: "S", secretRef: "vault:new" }, { key: "N", value: "" }, { key: "V", value: "changed-only" }]), prev);
    expect(result).toEqual({ kind: "compared", number: 7, added: 1, changed: 2, removed: 1, omitted: 0, changes: [
      { key: "N", operation: "added", after: "variable" },
      { key: "S", operation: "changed", before: "secret-reference", after: "secret-reference" },
      { key: "V", operation: "changed", before: "variable", after: "variable" },
      { key: "Z", operation: "removed", before: "variable" },
    ] });
    expect(JSON.stringify(result)).not.toMatch(/before-only|changed-only|vault:/);
  });
  it("does not confuse key ordering with a change", () => {
    const entries = [{ key: "A", value: "" }, { key: "B", secretRef: "vault:ref" }];
    expect(compare(project, env, svc(entries), revision([svc([...entries].reverse())]))).toMatchObject({ added: 0, removed: 0, changed: 0 });
  });
  it("distinguishes no recorded revision, new service, missing reads, stale snapshots and wrong scope", () => {
    const a = svc([]), rev = revision([]);
    expect(compare(project, undefined, a, rev).kind).toBe("unknown-environment");
    expect(compare(project, { ...env, projectId: "other" }, a, rev).kind).toBe("unknown-environment");
    expect(compare(project, { projectId: project }, a, rev).kind).toBe("no-revision");
    expect(compare(project, env, a, undefined).kind).toBe("unavailable");
    expect(compare(project, env, a, { ...rev, id: "stale" }).kind).toBe("unavailable");
    expect(compare(project, env, a, { ...rev, projectId: "other" }).kind).toBe("unavailable");
    expect(compare(project, env, a, rev)).toEqual({ kind: "new-service", number: 7 });
  });
  it("does not treat duplicate keys as an unchanged comparison", () => {
    const invalid = svc([{ key: "A", value: "1" }, { key: "A", value: "2" }]);
    expect(compare(project, env, invalid, revision([svc([])])).kind).toBe("unavailable");
    expect(compare(project, env, svc([]), revision([invalid])).kind).toBe("unavailable");
  });
});
