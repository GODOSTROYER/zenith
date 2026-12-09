/**
 * Simulated latency keeps a 30-minute sample history. Like health history it
 * is derived, not retained, so it must repeat itself exactly, agree with the
 * number a health poll reports, and never reach back before the deployment
 * that is answering.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Deployment, Environment, Revision } from "@/lib/domain/types";
import * as fixtures from "../alerts/_fixtures";

process.env.ZENITH_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "zenith-latency-"));

const { resetDb } = await import("@/lib/db/store");
const { latencySamples, health } = await import("@/lib/logsim");

const { NOW, ago, manifest } = fixtures;

const revision = (n: number, degrade?: boolean): Revision => ({
  id: `rev${n}`,
  projectId: "p1",
  number: n,
  manifest: manifest(degrade ? "degrade" : undefined),
  message: `r${n}`,
  author: { type: "user", id: "u1", name: "Ada" },
  createdAt: ago(200),
});

const deployment = (n: number, minutesAgo: number): Deployment =>
  ({
    id: `dep${n}`,
    projectId: "p1",
    environmentId: "env1",
    revisionId: `rev${n}`,
    status: "succeeded",
    createdAt: ago(minutesAgo),
    endedAt: ago(minutesAgo),
    steps: [],
    outputs: [],
    approved: true,
    actor: { type: "user", id: "u1", name: "Ada" },
  }) as unknown as Deployment;

const environment = (rev: number): Environment =>
  ({
    id: "env1",
    projectId: "p1",
    name: "sandbox",
    class: "sandbox",
    connectionId: "c1",
    region: "local",
    deployedRevisionId: `rev${rev}`,
    policies: { approvalRequired: false, allowStatefulDeletion: false },
    baseDomain: "test",
    createdAt: ago(500),
  }) as unknown as Environment;

const seed = (deployedMinutesAgo: number, degrade = false) =>
  resetDb({
    environments: [environment(1)],
    revisions: [revision(1, degrade)],
    deployments: [deployment(1, deployedMinutesAgo)],
  });

const SERVICE = "svc-api";
const T = NOW;

beforeAll(() => seed(90));
/* health() reads the wall clock; pin it so a bucket roll-over or an early clock cannot change the answer */
afterEach(() => vi.useRealTimers());
const pinClock = () => vi.useFakeTimers({ now: NOW, toFake: ["Date"] });

describe("latencySamples", () => {
  it("covers the last 30 minutes in 10-second steps, oldest first, ending now", () => {
    const s = latencySamples("env1", SERVICE, T);
    expect(s.length).toBeGreaterThanOrEqual(180);
    expect(s.length).toBeLessThanOrEqual(181);
    const times = s.map((x) => Date.parse(x.at));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(T - times[0]).toBeLessThanOrEqual(30 * 60_000 + 10_000);
    expect(T - times[times.length - 1]).toBeLessThan(10_000);
    for (const x of s) expect(Number.isInteger(x.ms) && x.ms >= 8 && x.ms < 78).toBe(true);
  });

  it("is deterministic — same inputs, same series", () => {
    expect(latencySamples("env1", SERVICE, T)).toEqual(latencySamples("env1", SERVICE, T));
  });

  it("agrees with the single number a health poll reports", () => {
    pinClock();
    const last = latencySamples("env1", SERVICE, Date.now()).at(-1)!;
    expect(last.ms).toBe(health("env1", SERVICE).latencyMs);
  });

  it("is attached to the health response", () => {
    pinClock();
    const h = health("env1", SERVICE);
    expect(h.latencySamples.length).toBeGreaterThan(100);
  });

  it("never reaches back before the deployment that is answering", () => {
    seed(5);
    const s = latencySamples("env1", SERVICE, T);
    expect(s.length).toBeGreaterThan(0);
    expect(Date.parse(s[0].at)).toBeGreaterThanOrEqual(T - 5 * 60_000);
    expect(s.length).toBeLessThanOrEqual(31);
    seed(90);
  });

  it("returns no samples — not padded ones — for a service that was never deployed", () => {
    expect(latencySamples("env1", "svc-ghost", T)).toEqual([]);
    pinClock();
    expect(health("env1", "svc-ghost").latencySamples).toEqual([]);
  });

  it("reads slower for a degraded service", () => {
    seed(90, true);
    const s = latencySamples("env1", SERVICE, T);
    expect(Math.max(...s.map((x) => x.ms))).toBeGreaterThan(78);
    seed(90);
  });
});
