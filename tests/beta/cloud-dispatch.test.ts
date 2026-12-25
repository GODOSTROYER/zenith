/** The cloud-dispatch switch: its truth table, what a hold may never stop, and that every workflow start goes through it. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tempDataDir } from "../_support/data-dir";
tempDataDir("zenith-cloud-dispatch-", { fast: true });
const { ctx, seed } = await import("../bridge/support");
const { q } = await import("@/lib/db/store");
const { awsPrivateBetaEnabled, cloudDispatchBlock, cloudStartBlock, HOLD_EXEMPT_DAY_TWO, providerOperationBlock } = await import("@/lib/beta/profile");
const { privateDeployBlock, privateWorkflowBlock } = await import("@/lib/bridge/guided-beta-admission");
const { MACHINE_HEALTH_OPERATIONS } = await import("@/lib/machines/telemetry");
const { waitlistConfig } = await import("@/lib/waitlist/config");
const { env } = await import("@/lib/env");
const { withCloudDispatchHold } = await import("@/lib/workflows/mixed-activities");

const profile = "aws-private";
const environment = () => q.environment(ctx.environmentId!)!;
const reservation = { workspaceId: ctx.workspaceId, projectId: ctx.projectId!, environmentId: ctx.environmentId!, deploymentId: "dep-1", revisionId: "bridge-r1" };
const set = (beta?: string, dispatch?: string) => { vi.stubEnv("ZENITH_BETA_PROFILE", beta); vi.stubEnv("ZENITH_CLOUD_DISPATCH", dispatch); };
beforeEach(() => { set(); seed("aws"); });
afterEach(() => vi.unstubAllEnvs());

describe("the switch", () => {
  it.each([
    [undefined, undefined, false], [undefined, "", false], [undefined, "on", false], [undefined, "off", true], ["off", undefined, false], ["off", "off", true],
    [profile, undefined, true], [profile, "", true], [profile, "off", true], [profile, "on", false],
  ])("profile %s with dispatch %s: held is %s", (beta, dispatch, held) => {
    expect(!!cloudDispatchBlock({ ZENITH_BETA_PROFILE: beta, ZENITH_CLOUD_DISPATCH: dispatch })).toBe(held);
  });
  it.each(["ON", "1", "true", "enabled"])("throws on the invalid value %s, with or without the profile, and at boot", value => {
    for (const beta of [undefined, profile]) expect(() => cloudDispatchBlock({ ZENITH_BETA_PROFILE: beta, ZENITH_CLOUD_DISPATCH: value })).toThrow("Invalid ZENITH_CLOUD_DISPATCH");
    set(undefined, value);
    expect(() => env()).toThrow("ZENITH_CLOUD_DISPATCH");
  });
  it("does not touch invite-only access or the provider allowlist", () => {
    vi.stubEnv("ZENITH_HOSTED_MODE", "1"); vi.stubEnv("ZENITH_WAITLIST_ADMIN_IDS", "10000000-0000-4000-8000-000000000002"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-only-no-provider");
    for (const dispatch of [undefined, "off", "on"]) {
      set(profile, dispatch);
      expect(awsPrivateBetaEnabled()).toBe(true);
      expect(waitlistConfig()).toMatchObject({ inviteOnly: true, gateEnabled: true });
      expect(providerOperationBlock("gcp")).toMatch(/only aws/i);
    }
  });
});

describe("what may start", () => {
  it("never holds teardown, its review, health reads or releasing an adopted object, even on an invalid value", () => {
    for (const [beta, dispatch] of [[profile, undefined], [undefined, "off"], [profile, "typo"]]) {
      set(beta, dispatch);
      expect(cloudStartBlock({ kind: "destroy" })).toBeUndefined();
      expect(cloudStartBlock({ kind: "teardownReview" })).toBeUndefined();
      for (const capability of HOLD_EXEMPT_DAY_TWO) expect(cloudStartBlock({ kind: "dayTwo", capability })).toBeUndefined();
    }
  });
  it("exempts exactly the machine health reads and the release", () => {
    expect([...HOLD_EXEMPT_DAY_TWO].sort()).toEqual([...MACHINE_HEALTH_OPERATIONS, "resource.release"].sort());
  });
  it("holds every kind that writes to a cloud, and an unnamed or unknown day-two capability", () => {
    set(undefined, "off");
    for (const kind of ["deploy", "mixedParent", "remediation", "dayTwo"] as const) expect(cloudStartBlock({ kind, reserved: true })?.reason).toBe("held");
    for (const capability of ["service.restart", "data.export", "drift.repair", "future.write"]) expect(cloudStartBlock({ kind: "dayTwo", capability })?.reason).toBe("held");
  });
  it("on alone never admits an unreserved deployment under the profile", () => {
    set(profile, "on");
    expect(cloudStartBlock({ kind: "deploy" })?.reason).toBe("unreserved");
    expect(cloudStartBlock({ kind: "mixedParent" })?.reason).toBe("unreserved");
    expect(cloudStartBlock({ kind: "deploy", reserved: true })).toBeUndefined();
    expect(cloudStartBlock({ kind: "dayTwo", capability: "service.restart" })).toBeUndefined();
    set(undefined, "on");
    expect(cloudStartBlock({ kind: "deploy" })).toBeUndefined();
    expect(cloudStartBlock({ kind: "mixedParent" })).toBeUndefined();
  });
});

describe("web admission", () => {
  it("needs both the switch and this environment's reservation for AWS under the profile", () => {
    set(profile);
    expect(privateDeployBlock(environment(), reservation)).toContain("not enabled");
    expect(privateWorkflowBlock(reservation)).toContain("not enabled");
    set(profile, "on");
    expect(privateDeployBlock(environment())).toContain("no durable reservation");
    expect(privateDeployBlock(environment(), { ...reservation, environmentId: "other" })).toContain("no durable reservation");
    expect(privateWorkflowBlock()).toContain("no durable reservation");
    expect(privateDeployBlock(environment(), reservation)).toBeUndefined();
    expect(privateWorkflowBlock(reservation)).toBeUndefined();
  });
  it("without the profile, holds real clouds only when off", () => {
    expect(privateDeployBlock(environment())).toBeUndefined();
    expect(privateWorkflowBlock()).toBeUndefined();
    set(undefined, "off");
    expect(privateDeployBlock(environment())).toContain("on hold");
    expect(privateWorkflowBlock()).toContain("on hold");
    seed("sandbox");
    expect(privateDeployBlock(environment())).toBeUndefined();
  });
});

describe("worker", () => {
  const input = { operationId: "op", planDigest: "a".repeat(64), lease: { scope: "env:e", holder: "h", fenceToken: 1 } } as never;
  it("refuses the first cloud write while held, as a clean non-retryable failure, and leaves the rest alone", async () => {
    const applyInfrastructure = vi.fn(async (_input: unknown) => ({ applied: 1, outputsDigest: "d" })), applyDestroyInfrastructure = vi.fn();
    const held = withCloudDispatchHold({ applyInfrastructure, applyDestroyInfrastructure });
    for (const [beta, dispatch] of [[profile, undefined], [undefined, "off"]]) {
      set(beta, dispatch);
      await expect(held.applyInfrastructure(input)).rejects.toMatchObject({ type: "StepFailed", nonRetryable: true, message: expect.stringContaining("nothing was changed") });
    }
    expect(applyInfrastructure).not.toHaveBeenCalled();
    expect(held.applyDestroyInfrastructure).toBe(applyDestroyInfrastructure);
    set(profile, "on");
    await expect(held.applyInfrastructure(input)).resolves.toEqual({ applied: 1, outputsDigest: "d" });
    expect(applyInfrastructure).toHaveBeenCalledExactlyOnceWith(input);
  });
});

describe("every workflow start goes through startWorkflowIntent", () => {
  const root = path.resolve(import.meta.dirname, "../..");
  const files = ["src", "workers"].flatMap(dir => readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
    .filter(file => /\.(?:[cm]?[jt]s|tsx)$/.test(file)).map(file => `${dir}/${file.split(path.sep).join("/")}`))
    .map(file => ({ file, text: readFileSync(path.join(root, file), "utf8") }));
  const matching = (pattern: RegExp) => files.filter(({ text }) => pattern.test(text)).map(({ file }) => file).sort();

  it("only the reviewed modules can send a start to the workflow engine", () => {
    // A new entry here bypasses the hold. Use startWorkflowIntent, or state why the workflow never writes to a customer cloud.
    expect(matching(/\.workflow\s*\.\s*(?:start|execute|signalWithStart|startUpdateWithStart|executeUpdateWithStart)\s*\(|\b(?:signalWith)?[sS]tartWorkflowExecution\s*\(/)).toEqual([
      "src/lib/capabilities/destroy-review-dispatch.ts", // read-only teardown review
      "src/lib/coding-agent/launcher.ts", // source changes in an isolated run, no customer cloud
      "src/lib/workflows/client.ts", // legacy direct starts, see the next test
      "src/lib/workflows/start-intent.ts",
      "workers/execution/packaged-client.ts", // image self-test against its own disposable engine
    ].sort());
  });
  it("the legacy direct starts gain no caller", () => {
    const legacy = files.filter(({ file, text }) => file !== "src/lib/workflows/client.ts"
      && [...text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*["'](?:@\/lib\/workflows\/client|(?:\.\.?\/)+(?:workflows\/)?client)["']/g)].some(match => /\bstart(?:Deploy|Destroy|DayTwo|Remediation|Reconcile)\w*/.test(match[1]))
      || /workflows\/client["']\)\)?\s*\.\s*start[A-Z]/.test(text)).map(({ file }) => file);
    expect(legacy).toEqual(["src/lib/platform/reconcile.ts"]); // drift repair, checked on the worker before its first cloud write
  });
  it("the callers of startWorkflowIntent are the ones with a test for the hold", () => {
    expect(matching(/\bstartWorkflowIntent\s*\(/)).toEqual([
      "src/lib/agent-access/v3/adapters.ts", "src/lib/bridge/workflow-start.ts", "src/lib/execution/mixed/start.ts",
      "src/lib/portability/start.ts", "src/lib/workflows/mixed-activities.ts", "src/lib/workflows/start-intent.ts",
    ]);
  });
});
