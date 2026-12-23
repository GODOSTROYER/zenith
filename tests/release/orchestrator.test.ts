/**
 * PROD-REL-01: the acceptance orchestrator. Contract level: the command runner is a fake that records argv and writes the
 * JSON a vitest run would write; nothing is executed and no cloud is reached. What is asserted is the honesty of the
 * report: a skip, a deferral or a missing gate is never a pass.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { classifyVitest, runAcceptance, runOrchestratorCli, scenarioStatus, type Exec, type LaneResult } from "../../scripts/release/acceptance-orchestrator";
import { memoryStore } from "../../scripts/release/checkpoint";
import { SCENARIOS, type Scenario } from "../../scripts/release/scenarios";
import { Scope, loadManifestFile } from "../../scripts/release/scope";
import { NOW, approvedScope, unapprovedShippedFile } from "./_support";

interface Plan { fail?: string[]; skip?: string[]; empty?: string[]; liveExit?: number }

function fakeExec(plan: Plan = {}): { exec: Exec; calls: string[][] } {
  const calls: string[][] = [];
  const exec: Exec = async (argv) => {
    calls.push([...argv]);
    const out = argv.find((a) => a.startsWith("--outputFile="));
    if (argv[0] === "git") return { code: 0, stdout: "0123456789abcdef0123456789abcdef01234567\n", stderr: "" };
    if (!out) return { code: plan.liveExit ?? 0, stdout: "", stderr: "" };
    const file = out.slice("--outputFile=".length);
    const failing = (plan.fail ?? []).some((id) => file.includes(`-${id}-`));
    const skipping = (plan.skip ?? []).some((id) => file.includes(`-${id}-`));
    const empty = (plan.empty ?? []).some((id) => file.includes(`-${id}-`));
    writeFileSync(file, JSON.stringify({ numPassedTests: empty ? 0 : 5, numFailedTests: failing ? 1 : 0, numPendingTests: skipping ? 2 : 0, numTodoTests: 0 }));
    return { code: failing ? 1 : 0, stdout: "", stderr: "" };
  };
  return { exec, calls };
}

const outDir = (): string => mkdtempSync(path.join(os.tmpdir(), "zaccept-"));
const base = (over: Partial<Parameters<typeof runAcceptance>[0]> = {}) => ({ root: process.cwd(), outDir: outDir(), runId: "run-1", includeLive: false, ...over });
const byId = (r: Awaited<ReturnType<typeof runAcceptance>>, id: string) => r.scenarios.find((s) => s.id === id)!;

describe("classifyVitest", () => {
  it("never calls skips, missing output or zero tests a clean pass", () => {
    expect(classifyVitest(0, { numPassedTests: 4 }).status).toBe("passed");
    expect(classifyVitest(0, { numPassedTests: 4, numPendingTests: 1 }).status).toBe("passed_with_skips");
    expect(classifyVitest(0, { numPassedTests: 4, numTodoTests: 1 }).status).toBe("passed_with_skips");
    expect(classifyVitest(0, { numPassedTests: 0, numPendingTests: 3 }).status).toBe("no_tests");
    expect(classifyVitest(0, undefined).status).toBe("no_tests");
    expect(classifyVitest(1, undefined).status).toBe("failed");
    expect(classifyVitest(1, { numPassedTests: 9, numFailedTests: 1 }).status).toBe("failed");
    expect(classifyVitest(0, { numPassedTests: 9, numFailedTests: 1 }).status).toBe("failed");
  });
});

describe("scenarioStatus", () => {
  const lane = (status: LaneResult["status"], kind: LaneResult["kind"] = "local_engine"): LaneResult => ({ scenarioId: "s", laneId: "l", kind, status, detail: "" });
  const withLive: Pick<Scenario, "lanes"> = { lanes: [{ id: "a", kind: "contract", files: [] }, { id: "b", kind: "live_sandbox", command: [], files: [], scopeHarness: "x", gates: [], skipExitCodes: [], deferredBecause: "because" }] };
  const withoutLive: Pick<Scenario, "lanes"> = { lanes: [{ id: "a", kind: "contract", files: [] }] };
  it("derives a status that is only verified_live when the live lane passed", () => {
    expect(scenarioStatus(withLive, [lane("passed", "contract"), lane("passed_live", "live_sandbox")])).toBe("verified_live");
    expect(scenarioStatus(withLive, [lane("passed", "contract"), lane("deferred", "live_sandbox")])).toBe("local_passed_live_pending");
    expect(scenarioStatus(withLive, [lane("passed", "contract"), lane("skipped", "live_sandbox")])).toBe("local_passed_live_pending");
    expect(scenarioStatus(withoutLive, [lane("passed", "contract")])).toBe("local_passed");
    expect(scenarioStatus(withoutLive, [lane("passed_with_skips", "contract")])).toBe("incomplete");
    expect(scenarioStatus(withoutLive, [lane("failed", "contract")])).toBe("failed");
    expect(scenarioStatus(withLive, [lane("passed", "contract"), lane("failed", "live_sandbox")])).toBe("failed");
    expect(scenarioStatus(withoutLive, [lane("not_run", "contract")])).toBe("not_run");
  });
});

describe("runAcceptance", () => {
  it("runs local lanes, defers live lanes and never reports a deferred lane as a pass", async () => {
    const { exec, calls } = fakeExec();
    const report = await runAcceptance(base({ only: ["install", "stateful-traffic"] }), { exec, store: memoryStore(), now: () => NOW });
    expect(byId(report, "install").status).toBe("local_passed");
    const stateful = byId(report, "stateful-traffic");
    expect(stateful.status).toBe("local_passed_live_pending");
    expect(stateful.lanes.find((l) => l.kind === "live_sandbox")).toMatchObject({ status: "deferred" });
    expect(report.summary).toMatchObject({ total: 2, local_passed: 1, local_passed_live_pending: 1, verified_live: 0 });
    expect(report.statement).toContain("not-run lane is not evidence");
    expect(calls.some((c) => c.includes("scripts/acceptance/mixed/live-run.ts"))).toBe(false);
    expect(calls.filter((c) => c[0] === "node").every((c) => c.includes("--maxWorkers=1") && c.includes("--reporter=json"))).toBe(true);
    expect(report.sourceCommit).toBe("0123456789abcdef0123456789abcdef01234567");
  });

  it("records a failing lane as failed and a skipping lane as incomplete", async () => {
    const { exec } = fakeExec({ fail: ["drift-repair"], skip: ["rotation"], empty: ["export"] });
    const report = await runAcceptance(base({ only: ["drift-repair", "rotation", "export", "install"] }), { exec, store: memoryStore(), now: () => NOW });
    expect(byId(report, "drift-repair").status).toBe("failed");
    expect(byId(report, "rotation").status).toBe("incomplete");
    expect(byId(report, "rotation").lanes[0]!.detail).toContain("SKIPPED");
    expect(byId(report, "export").status).toBe("incomplete");
    expect(byId(report, "install").status).toBe("local_passed");
    expect(report.summary.failed).toBe(1);
  });

  it("does not run live lanes without --include-live, an approved scope and the harness gates", async () => {
    const unapproved = new Scope(loadManifestFile(unapprovedShippedFile()), () => NOW);
    const a = fakeExec();
    const r1 = await runAcceptance(base({ only: ["mixed-recovery"], includeLive: true }), { exec: a.exec, store: memoryStore(), now: () => NOW, scope: unapproved, env: {} });
    const live1 = byId(r1, "mixed-recovery").lanes.find((l) => l.kind === "live_sandbox")!;
    expect(live1.status).toBe("deferred");
    expect(live1.detail).toContain("scope manifest refuses");
    expect(a.calls.some((c) => c.includes("scripts/acceptance/mixed/live-recovery.ts"))).toBe(false);

    const b = fakeExec();
    const r2 = await runAcceptance(base({ only: ["mixed-recovery"], includeLive: true }), { exec: b.exec, store: memoryStore(), now: () => NOW, scope: approvedScope(), env: {} });
    const live2 = byId(r2, "mixed-recovery").lanes.find((l) => l.kind === "live_sandbox")!;
    expect(live2.status).toBe("deferred");
    expect(live2.missingGates).toContain("ZENITH_LIVE_MIXED=1");
    expect(b.calls.some((c) => c.includes("scripts/acceptance/mixed/live-recovery.ts"))).toBe(false);
  });

  it("runs a live lane only when everything is in place, and keeps a declined harness a skip", async () => {
    const env = { ZENITH_LIVE_MIXED: "1", ZENITH_LIVE_MIXED_RECOVERY: "1", ZENITH_LIVE_MIXED_FAULT: "blackhole", ZENITH_LIVE_MIXED_RUN_ID: "zlive-202610071200-abcd", ZENITH_LIVE_MIXED_ENTRY_URL: "https://x.example", ZENITH_LIVE_MIXED_READBACK_DB_URL_FILE: "/f" };
    const declined = fakeExec({ liveExit: 2 });
    const r1 = await runAcceptance(base({ only: ["mixed-recovery"], includeLive: true }), { exec: declined.exec, store: memoryStore(), now: () => NOW, scope: approvedScope(), env });
    expect(byId(r1, "mixed-recovery").lanes.find((l) => l.kind === "live_sandbox")).toMatchObject({ status: "skipped" });
    expect(byId(r1, "mixed-recovery").status).toBe("local_passed_live_pending");

    const ok = fakeExec({ liveExit: 0 });
    const r2 = await runAcceptance(base({ only: ["mixed-recovery"], includeLive: true }), { exec: ok.exec, store: memoryStore(), now: () => NOW, scope: approvedScope(), env });
    expect(ok.calls.some((c) => c.includes("scripts/acceptance/mixed/live-recovery.ts"))).toBe(true);
    expect(byId(r2, "mixed-recovery").status).toBe("verified_live");

    const failed = fakeExec({ liveExit: 1 });
    const r3 = await runAcceptance(base({ only: ["mixed-recovery"], includeLive: true }), { exec: failed.exec, store: memoryStore(), now: () => NOW, scope: approvedScope(), env });
    expect(byId(r3, "mixed-recovery").status).toBe("failed");
  });

  it("resumes: a lane that passed is not run again; a failed one is", async () => {
    const store = memoryStore();
    const dir = outDir();
    const first = fakeExec({ fail: ["rotation"] });
    const r1 = await runAcceptance({ root: process.cwd(), outDir: dir, runId: "resume-1", includeLive: false, only: ["install", "rotation"] }, { exec: first.exec, store, now: () => NOW });
    expect(byId(r1, "rotation").status).toBe("failed");
    // PROD-REL-04: the exact command that continues this run, written before the first lane and kept while a lane is left.
    const resume = `npx tsx scripts/release/acceptance-orchestrator.ts run --only install,rotation --out '${dir}' --run-id resume-1`;
    expect(store.snapshot()!.nextCommands).toEqual([resume]);
    expect(store.snapshot()!.unattendedClaims).toBe(false);
    const second = fakeExec();
    const r2 = await runAcceptance({ root: process.cwd(), outDir: dir, runId: "resume-1", includeLive: false, only: ["install", "rotation"] }, { exec: second.exec, store, now: () => NOW });
    expect(byId(r2, "install").status).toBe("local_passed");
    expect(byId(r2, "rotation").status).toBe("local_passed");
    const reran = second.calls.filter((c) => c[0] === "node");
    expect(reran).toHaveLength(1);
    expect(reran[0]!.some((a) => a.includes("-rotation-"))).toBe(true);
    const saved = JSON.parse(readFileSync(path.join(dir, "resume-1", "acceptance-report.json"), "utf8")) as { summary: { failed: number } };
    expect(saved.summary.failed).toBe(0);
    expect(store.snapshot()!.nextCommands).toEqual([]);
  });

  it.each([false, true])("isolates concurrent reporter evidence for identical run IDs in separate output directories (live = %s)", async live => {
    const firstWritten = Promise.withResolvers<void>(), releaseFirst = Promise.withResolvers<void>();
    const paths: string[] = [];
    const fixture = fakeExec();
    const child = (first: boolean): Exec => async (argv, opts) => {
      if (argv[0] === "git" || (live && argv[0] === "node")) return fixture.exec(argv, opts);
      const report = argv.find(a => a.startsWith("--outputFile="))!.slice("--outputFile=".length);
      paths.push(report);
      writeFileSync(report, JSON.stringify({ numPassedTests: 3, numFailedTests: 0, numPendingTests: first ? 1 : 0 }));
      if (first) { firstWritten.resolve(); await releaseFirst.promise; }
      return { code: 0, stdout: "", stderr: "" };
    };
    const selected = { runId: "same-run-id", includeLive: live, only: [live ? "dns-tls" : "install"] };
    const deps = { now: () => NOW, scope: approvedScope(), env: { ZENITH_LIVE_MIXED: "1", ZENITH_LIVE_MIXED_API_URL: "https://fixture.invalid", ZENITH_LIVE_MIXED_PLAN_ID: "fixture", ZENITH_LIVE_MIXED_TOKEN_FILE: "/fixture", ZENITH_LIVE_MIXED_CLIENT_CERT_FILE: "/fixture", ZENITH_LIVE_MIXED_CLIENT_KEY_FILE: "/fixture" } };
    // The older run reads after the newer run has completed; neither shares checkpoint/output storage.
    const a = runAcceptance(base(selected), { ...deps, exec: child(true), store: memoryStore() });
    await firstWritten.promise;
    const b = await runAcceptance(base(selected), { ...deps, exec: child(false), store: memoryStore() }).finally(() => releaseFirst.resolve());
    const older = await a;
    expect(older.scenarios[0]!.status).toBe(live ? "local_passed_live_pending" : "incomplete");
    expect(b.scenarios[0]!.status).toBe(live ? "verified_live" : "local_passed");
    expect(new Set(paths).size).toBe(2);
    // Raw Vitest output is transient; the persistent lane files contain only the reduced evidence.
    expect(paths.some(p => existsSync(p))).toBe(false);
  });
  it("records the exact resume command before the first lane runs, quoting the out directory", async () => {
    const store = memoryStore();
    const dir = path.join(outDir(), "it's here");
    let seen: string[] | undefined;
    const exec: Exec = async (argv, options) => {
      if (argv[0] === "node") seen ??= [...store.snapshot()!.nextCommands];
      return fakeExec().exec(argv, options);
    };
    await runAcceptance({ root: process.cwd(), outDir: dir, runId: "resume-2", includeLive: true, only: ["install"] }, { exec, store, now: () => NOW, scope: approvedScope() });
    expect(seen).toEqual([`npx tsx scripts/release/acceptance-orchestrator.ts run --only install --out '${dir.replace("'", "'\\''")}' --run-id resume-2 --include-live`]);
  });

  it("rejects unknown scenarios and unsafe run ids", async () => {
    await expect(runAcceptance(base({ only: ["nope"] }), { exec: fakeExec().exec, store: memoryStore() })).rejects.toThrow("Unknown scenario");
    await expect(runAcceptance(base({ runId: "bad id & x" }), { exec: fakeExec().exec, store: memoryStore() })).rejects.toThrow("run id");
  });

  it("covers every scenario in the map when run unrestricted", async () => {
    const { exec } = fakeExec();
    const report = await runAcceptance(base({ runId: "all-1" }), { exec, store: memoryStore(), now: () => NOW });
    expect(report.scenarios.map((s) => s.id)).toEqual(SCENARIOS.map((s) => s.id));
    expect(report.summary.verified_live).toBe(0);
    expect(report.scenarios.every((s) => s.lanes.filter((l) => l.kind === "live_sandbox").every((l) => l.status === "deferred"))).toBe(true);
  });
});

describe("cli", () => {
  const io = () => { const out: string[] = []; const err: string[] = []; return { out, err, io: { out: (s: string) => { out.push(s); }, err: (s: string) => { err.push(s); } } }; };
  // The child commands are synthetic; this drives the real CLI, classifier and report writer, never a provider.
  it.each([
    { name: "offline rehearsal", only: "mixed-recovery", live: false, gated: false, child: 0, code: 0, evidence: "local_passed_live_pending" },
    { name: "approved scope but missing gates", only: "mixed-recovery", live: true, gated: false, child: 0, code: 2, evidence: "local_passed_live_pending" },
    { name: "declined live harness", only: "mixed-recovery", live: true, gated: true, child: 2, code: 2, evidence: "local_passed_live_pending" },
    { name: "only a local lane", only: "install", live: true, gated: true, child: 0, code: 2, evidence: "local_passed" },
    { name: "one verified and one pending", only: "mixed-recovery,stateful-traffic", live: true, gated: true, child: 0, code: 2, evidence: "verified_live" },
    { name: "one verified live lane alongside local-only coverage", only: "mixed-recovery,install", live: true, gated: true, child: 0, code: 0, evidence: "verified_live" },
    { name: "failed live harness and pending lane", only: "mixed-recovery,stateful-traffic", live: true, gated: true, child: 1, code: 1, evidence: "failed" },
  ])("reports $name honestly at process exit", async ({ only, live, gated, child, code, evidence }) => {
    const a = io();
    const dir = outDir();
    const args = ["run", "--only", only, "--out", dir, "--run-id", "cli-gate", ...(live ? ["--include-live"] : [])];
    const env = gated ? { ZENITH_LIVE_MIXED: "1", ZENITH_LIVE_MIXED_RECOVERY: "1", ZENITH_LIVE_MIXED_FAULT: "blackhole", ZENITH_LIVE_MIXED_RUN_ID: "zlive-202610071200-abcd", ZENITH_LIVE_MIXED_ENTRY_URL: "https://fixture.invalid", ZENITH_LIVE_MIXED_READBACK_DB_URL_FILE: "/fixture" } : {};
    const { exec } = fakeExec({ liveExit: child });
    expect(await runOrchestratorCli(args, a.io, process.cwd(), { exec, store: memoryStore(), now: () => NOW, scope: approvedScope(), env })).toBe(code);
    expect(a.out.join("")).toContain(evidence);
    const report = JSON.parse(readFileSync(path.join(dir, "cli-gate", "acceptance-report.json"), "utf8"));
    expect(report.scenarios.some((scenario: { status: string }) => scenario.status === evidence)).toBe(true);
    if (code === 2) expect(a.err.join("")).toMatch(/live/i);
  });
  it("lists and checks the map", async () => {
    const a = io();
    expect(await runOrchestratorCli(["list"], a.io)).toBe(0);
    expect(a.out.join("")).toContain("stateful-traffic");
    const b = io();
    expect(await runOrchestratorCli(["check"], b.io)).toBe(0);
    expect(b.out.join("")).toContain("all present");
    const c = io();
    expect(await runOrchestratorCli(["nope"], c.io)).toBe(2);
  });
});

describe("forwardOperatedDiagnostics", () => {
  it("forwards only fixed-format diagnostic lines, and only with the opt-in flag", async () => {
    const { forwardOperatedDiagnostics } = await import("../../scripts/release/acceptance-orchestrator");
    const stderr = ["operated step browser-approved-deployments failed: journey:approval-required", "secret=hunter2 at /etc/zenith/key", "command-failed docker compose up exit=1 []", "operated outside-step failed: unclassified Error"].join("\n");
    const lines: string[] = [];
    forwardOperatedDiagnostics({}, stderr, line => lines.push(line));
    expect(lines).toEqual([]);
    forwardOperatedDiagnostics({ ZENITH_OPERATED_DIAGNOSTICS: "1" }, stderr, line => lines.push(line));
    expect(lines.join("")).not.toContain("hunter2");
    expect(lines).toHaveLength(3);
  });
});
