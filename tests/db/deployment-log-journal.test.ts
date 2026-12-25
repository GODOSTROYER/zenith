import { afterEach, describe, expect, it, vi } from "vitest";
import type { Deployment } from "@/lib/domain/types";
import { readDeploymentLogSnapshot } from "@/lib/server/deployment-log-journal";

vi.mock("@/lib/db/store", () => ({ isPostgres: () => true }));
const d = { id: "deployment-a", executor: "workflow", steps: [], status: "failed" } as unknown as Deployment;
const row = { workspace_id: "workspace-a", deployment_id: d.id, seq: 2, ts: "2026-01-01T00:00:00+00:00",
  step_id: "step-build", stream: "info", line: "Recorded build error" };

function syntheticDatabase(response: Response) {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://database.test.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "local-test-key");
  const fetch = vi.fn(async () => response);
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const read = (view: "deployment" | "build" = "build", signal = new AbortController().signal) => readDeploymentLogSnapshot("workspace-a", d, view, signal);

describe("bounded Postgres journal transport (synthetic results)", () => {
  it("selects log fields and a bounded descending page on the deployment and workspace key", async () => {
    const fetch = syntheticDatabase(Response.json([row]));
    expect(await read()).toMatchObject({ providerOutput: "not-collected", lines: [{ seq: 2, line: "Recorded build error" }] });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = (fetch.mock.calls[0] as unknown as [string, RequestInit]);
    const query = new URL(url).searchParams;
    expect(init.method).toBe("GET");
    expect(query.get("workspace_id")).toBe("eq.workspace-a");
    expect(query.get("deployment_id")).toBe("eq.deployment-a");
    expect(query.get("body->>type")).toBe("eq.log");
    expect(query.get("body->>stepId")).toBe("eq.step-build");
    expect(query.get("order")).toBe("seq.desc");
    expect(query.get("limit")).toBe("101");
  });

  it("leaves copied build output out of the query unless this reader may see it, and refuses it if it comes back anyway", async () => {
    const copied = { ...row, src: { build: "p:1", service: "container_service/api", at: 1 } };
    const fetch = syntheticDatabase(Response.json([copied]));
    await expect(read()).rejects.toThrow("journal did not match");
    expect(new URL((fetch.mock.calls[0] as unknown as [string])[0]).searchParams.get("body->src")).toBe("is.null");
    const allowed = syntheticDatabase(Response.json([copied]));
    expect((await readDeploymentLogSnapshot("workspace-a", d, "build", new AbortController().signal, { buildOutput: true })).lines).toMatchObject([{ seq: 2, service: "api" }]);
    expect(new URL((allowed.mock.calls[0] as unknown as [string])[0]).searchParams.has("body->src")).toBe(false);
  });

  it("treats mismatched readback as unavailable instead of rendering those rows", async () => {
    syntheticDatabase(Response.json([{ ...row, workspace_id: "workspace-b" }]));
    await expect(read()).rejects.toThrow("journal did not match");
  });

  it("stops a database response above the allowed bytes without assuming Content-Length", async () => {
    const large = Response.json([{ ...row, line: "x".repeat(530_000) }]);
    expect(large.headers.get("content-length")).toBeNull();
    syntheticDatabase(large);
    await expect(read("deployment")).rejects.toThrow("response exceeded");
  });

  it("does not read the backend after cancellation", async () => {
    const fetch = syntheticDatabase(Response.json([row]));
    await expect(read("deployment", AbortSignal.abort())).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
});
