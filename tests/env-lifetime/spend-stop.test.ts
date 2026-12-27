import { execFileSync } from "node:child_process";
import { createSign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openPlatformDb, type PlatformDbHandle } from "@/lib/controlplane/db";
import { confirmSnsSubscription, SnsRefusedError, verifySnsMessage } from "@/lib/env-lifetime/sns-message";
import { pauseForSpendAlert } from "@/lib/env-lifetime/spend-stop";
import { startsWhilePaused } from "@/lib/env-lifetime/pause";
import { getMaintenance, maintenanceHistory, setMaintenance } from "@/lib/ops/store";

const mocks = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/server/cron", async (original) => ({ ...await original<object>(), ensurePlatformCron: async () => true }));
vi.mock("@/lib/controlplane/db", async (original) => ({ ...await original<object>(), platformDb: async () => mocks.db }));

/** A locally generated certificate stands in for the AWS one; the signature check itself is the real one. */
const TOPIC = "arn:aws:sns:eu-west-1:123456789012:zenith-spend-alerts";
const CERT_URL = "https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-abc123.pem";
// A minute ahead, so the certificate made below is already valid; SNS clocks may differ by five.
const NOW = Date.now() + 60_000;
let dir = "", key = "", cert = "", otherKey = "", db: PlatformDbHandle;
beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "zenith-sns-"));
  const make = (name: string) => execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=sns.amazonaws.com", "-keyout", path.join(dir, `${name}.key`), "-out", path.join(dir, `${name}.pem`)], { stdio: "ignore" });
  make("a"); make("b");
  key = readFileSync(path.join(dir, "a.key"), "utf8"); cert = readFileSync(path.join(dir, "a.pem"), "utf8"); otherKey = readFileSync(path.join(dir, "b.key"), "utf8");
  mocks.db = db = await openPlatformDb({ kind: "pglite" });
}, 60_000);
afterAll(async () => { rmSync(dir, { recursive: true, force: true }); await db?.close(); });
beforeEach(async () => { await db.query("delete from platform.ops_maintenance"); await db.query("delete from platform.idempotency_keys"); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

type Fields = Record<string, string>;
const base = (over: Fields = {}): Fields => ({ Type: "Notification", MessageId: "11111111-2222-3333-4444-555555555555", TopicArn: TOPIC, Subject: "AWS Budgets", Message: "limit reached", Timestamp: new Date(NOW).toISOString(), SignatureVersion: "2", SigningCertURL: CERT_URL, ...over });
function signed(fields: Fields, privateKey = key): string {
  const names = fields.Type === "Notification" ? ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"] : ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"];
  const text = names.filter((n) => fields[n] !== undefined).map((n) => `${n}\n${fields[n]}\n`).join("");
  return JSON.stringify({ ...fields, Signature: createSign("RSA-SHA256").update(text).sign(privateKey, "base64") });
}
const fetchCertificate = vi.fn(async () => cert);
const verify = (raw: string, now = NOW) => verifySnsMessage(raw, { topicArns: [TOPIC], now, fetchCertificate });

describe("SNS messages", () => {
  it("accepts a message AWS signed for our topic", async () => expect(await verify(signed(base()))).toMatchObject({ MessageId: base().MessageId }));
  it.each<[string, () => string, string]>([
    ["another signer", () => signed(base(), otherKey), "signature"],
    ["a changed message", () => JSON.stringify({ ...JSON.parse(signed(base())), Message: "changed" }), "signature"],
    ["a changed time", () => JSON.stringify({ ...JSON.parse(signed(base())), Timestamp: new Date(NOW - 1000).toISOString() }), "signature"],
    ["another topic", () => signed(base({ TopicArn: `${TOPIC}-2` })), "topic"],
    ["an old message", () => signed(base({ Timestamp: new Date(NOW - 3 * 3_600_000).toISOString() })), "stale"],
    ["a future message", () => signed(base({ Timestamp: new Date(NOW + 3_600_000).toISOString() })), "stale"],
    ["the older signature version", () => signed(base({ SignatureVersion: "1" })), "malformed"],
    ["text that is not JSON", () => "{", "malformed"],
  ])("refuses %s", async (_name, raw, reason) => { await expect(verify(raw())).rejects.toMatchObject({ name: "SnsRefusedError", reason }); });
  it.each(["http://sns.eu-west-1.amazonaws.com/SimpleNotificationService-abc.pem", "https://example.test/SimpleNotificationService-abc.pem", "https://sns.us-east-1.amazonaws.com/SimpleNotificationService-abc.pem",
    "https://sns.eu-west-1.amazonaws.com.example.test/SimpleNotificationService-abc.pem", "https://u@sns.eu-west-1.amazonaws.com/SimpleNotificationService-abc.pem", "https://sns.eu-west-1.amazonaws.com/a/../other.pem", "https://sns.eu-west-1.amazonaws.com:8443/SimpleNotificationService-abc.pem"])("never fetches a certificate from %s", async (SigningCertURL) => {
    fetchCertificate.mockClear();
    await expect(verify(signed(base({ SigningCertURL })))).rejects.toMatchObject({ reason: "certificate" });
    expect(fetchCertificate).not.toHaveBeenCalled();
  });
  it("refuses an expired certificate and asks for redelivery when it cannot be fetched", async () => {
    const later = NOW + 4 * 86_400_000;
    await expect(verify(signed(base({ Timestamp: new Date(later).toISOString() })), later)).rejects.toMatchObject({ reason: "certificate" });
    await expect(verifySnsMessage(signed(base()), { topicArns: [TOPIC], now: NOW, fetchCertificate: () => Promise.reject(new Error("down")) })).rejects.toMatchObject({ name: "SnsUnavailableError" });
  });
  it("confirms a subscription at an address it builds itself", async () => {
    const m = await verify(signed({ Type: "SubscriptionConfirmation", MessageId: "11111111-2222", TopicArn: TOPIC, Message: "confirm", Timestamp: new Date(NOW).toISOString(), SignatureVersion: "2", SigningCertURL: CERT_URL, SubscribeURL: "https://example.test/elsewhere", Token: "tok&x=1" }));
    const get = vi.fn(async () => "");
    await confirmSnsSubscription(m, get);
    expect(get).toHaveBeenCalledWith(`https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription&TopicArn=${encodeURIComponent(TOPIC)}&Token=tok%26x%3D1&AuthenticateOnUnsubscribe=true`);
    await expect(confirmSnsSubscription({ ...m, Type: "Notification" }, get)).rejects.toBeInstanceOf(SnsRefusedError);
  });
});

const alert = (id = "11111111-2222-3333-4444-555555555555") => ({ MessageId: id, TopicArn: TOPIC, Timestamp: new Date(NOW).toISOString() });
describe("pausing for an alert", () => {
  it("pauses once, and a repeat after an operator resumed changes nothing", async () => {
    expect(await pauseForSpendAlert(db, alert())).toMatchObject({ paused: true, state: { mode: "dispatch_paused", version: 1, updatedBy: "system:spend-alert" } });
    await setMaintenance(db, { mode: "off", actor: "operator" });
    expect(await pauseForSpendAlert(db, alert())).toMatchObject({ paused: false, state: { mode: "off" } });
    expect(await pauseForSpendAlert(db, alert("99999999-2222"))).toMatchObject({ paused: true });
    expect((await maintenanceHistory(db)).map((h) => h.mode).slice(0, 3)).toEqual(["dispatch_paused", "off", "dispatch_paused"]);
  });
  it("keeps a stricter mode and the operator's reason", async () => {
    await setMaintenance(db, { mode: "read_only", reason: "Database move", actor: "operator" });
    const { state } = await pauseForSpendAlert(db, alert());
    expect(state.mode).toBe("read_only");
    expect(state.reason).toContain("Already set: Database move");
  });
  it("forgets the alert when the pause cannot be written, so the next delivery still pauses", async () => {
    await db.query("create function platform.lose_history() returns trigger language plpgsql as $$ begin raise exception 'synthetic failure'; end $$");
    await db.query("create trigger lose_history before insert on platform.ops_maintenance_history for each row execute function platform.lose_history()");
    try { await expect(pauseForSpendAlert(db, alert())).rejects.toThrow(); }
    finally { await db.query("drop trigger lose_history on platform.ops_maintenance_history"); await db.query("drop function platform.lose_history()"); }
    expect((await getMaintenance(db)).mode).toBe("off");
    expect(await pauseForSpendAlert(db, alert())).toMatchObject({ paused: true });
  });
});

describe("the endpoint", () => {
  const post = async (body: string) => (await import("@/app/api/internal/spend-alert/route")).POST(new NextRequest("https://zenith.example.test/api/internal/spend-alert", { method: "POST", body }));
  it("is off until a topic is configured, and refuses anything unsigned without reading the control store", async () => {
    vi.stubEnv("ZENITH_SPEND_ALERT_TOPIC_ARNS", "");
    expect((await post(signed(base()))).status).toBe(503);
    vi.stubEnv("ZENITH_SPEND_ALERT_TOPIC_ARNS", TOPIC);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(cert)));
    expect((await post("{}")).status).toBe(400);
    expect((await post(signed(base(), otherKey))).status).toBe(403);
    expect((await post("x".repeat(310 * 1024))).status).toBe(413);
  });
  it("pauses dispatch for a signed alert", async () => {
    vi.stubEnv("ZENITH_SPEND_ALERT_TOPIC_ARNS", TOPIC);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(cert)));
    expect(await (await post(signed(base()))).json()).toEqual({ status: "paused" });
    expect(await (await post(signed(base()))).json()).toEqual({ status: "already_handled" });
    expect((await getMaintenance(db)).mode).toBe("dispatch_paused");
  });
});

it("a pause still lets teardown and rollback start; read-only lets nothing start", () => {
  const kinds = ["deploy", "rollback", "destroy", "dayTwo", "remediation", "runner_job", "export"] as const;
  expect(kinds.filter((k) => startsWhilePaused("dispatch_paused", k))).toEqual(["rollback", "destroy"]);
  expect(kinds.filter((k) => startsWhilePaused("read_only", k))).toEqual([]);
  expect(kinds.filter((k) => startsWhilePaused("off", k))).toEqual([...kinds]);
});
