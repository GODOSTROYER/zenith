/**
 * Runtime log redaction where a read begins or ends inside a secret. CloudWatch is a mocked client; every secret is fake.
 * `serve` answers only the search, so what came before a read cannot be read; `serveAll` answers both calls.
 */
import { CloudWatchLogsClient, FilterLogEventsCommand, GetLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";
import { mockClient } from "aws-sdk-client-mock";
import { afterEach, describe, expect, it } from "vitest";
import { readLogLine, readLogPage } from "@/lib/observability/aws-log-pages";
import { getLogEvents, streamsOf } from "../api/_live-signals";
import { CANARY } from "./_fixtures";

const logs = mockClient(CloudWatchLogsClient);
afterEach(() => logs.reset());
const END = Date.parse("2026-12-20T12:00:00.000Z"), FROM = END - 60 * 60_000;
/** The first read covers the last five minutes, the next one what is before it. */
const EDGE = END - 5 * 60_000 + 1;
const targets = [{ serviceId: "svc", group: "/zenith/zenith-env-a-api" }];
const serve = (events: { at: number; message: string }[]) => logs.on(FilterLogEventsCommand).callsFake((q) => ({
  events: events.map((e, i) => ({ timestamp: e.at, message: e.message, eventId: `event-${i}`, logStreamName: "s/web/0123456789abcdef" }))
    .filter((e) => e.timestamp >= q.startTime && e.timestamp <= q.endTime) }));
const client = () => new CloudWatchLogsClient({ region: "us-east-1" });
const read = async () => (await readLogPage(client(), { targets, from: FROM, to: END, limit: 100 }, new AbortController().signal)).lines;

/** A key printed by a logger that prefixes every line, and whose last line is short, as in every PEM file. */
const KEY = ["-----BEGIN RSA PRIVATE KEY-----", "MIIEowIBAAKCAQEACANARYKEYBODYCANARYKEYBODYCANARYKEYBODYCANARYKEY", "CANARYLASTLINE==", "-----END RSA PRIVATE KEY-----"].map((l) => `[api] ${l}\n`);

describe("a private key printed one line per event", () => {
  it("is masked when one read covers it", async () => {
    serve(KEY.map((message, i) => ({ at: EDGE + 1000 + i, message })));
    expect(JSON.stringify(await read())).not.toContain("CANARY");
  });
  it("is masked when a read begins after its first line", async () => {
    serve(KEY.map((message, i) => ({ at: EDGE - 1 + i, message })));
    expect(JSON.stringify(await read())).not.toContain("CANARY");
  });
  it("stays masked when one of its lines is opened by its id", async () => {
    serve(KEY.map((message, i) => ({ at: EDGE + 1000 + i, message })));
    const masked = (await read()).find((l) => Date.parse(l.ts) === EDGE + 1001)!;
    expect(masked.message).toContain("REDACTED");
    const opened = await readLogLine(client(), targets, masked.id, { from: FROM, to: END }, new AbortController().signal);
    expect(opened!.message).not.toContain("CANARY");
  });
  it("is masked when a terminal colour sits inside its first line", async () => {
    serve(KEY.map((message, i) => ({ at: EDGE + 1000 + i, message: message.replace("RSA PRIVATE", "RSA \u001b[0mPRIVATE") })));
    expect(JSON.stringify(await read())).not.toContain("CANARY");
  });
});

describe("a long line the log driver cut in two", () => {
  const line = `${"x ".repeat(8000)}DATABASE_URL=postgres://app:${CANARY.dbUrlPassword}@db.internal:5432/app ready\n`;
  const cut = line.indexOf(CANARY.dbUrlPassword) + 3;
  const parts = (at: number) => [{ at, message: line.slice(0, cut) }, { at: at + 1, message: line.slice(cut) }];
  it("shows no part of its secret when one read covers both halves", async () => {
    serve(parts(EDGE + 1000));
    expect(JSON.stringify(await read())).not.toContain(CANARY.dbUrlPassword.slice(3));
  });
  it("shows no part of its secret when a read begins between the halves", async () => {
    serve(parts(EDGE - 1));
    expect(JSON.stringify(await read())).not.toContain(CANARY.dbUrlPassword.slice(3));
  });
});

describe("what came before a read", () => {
  const STREAM = "s/web/0123456789abcdef";
  const serveAll = (events: { at: number; message: string }[]) => {
    serve(events);
    logs.on(GetLogEventsCommand).callsFake(getLogEvents(streamsOf({ [targets[0].group]: events.map((e) => ({ timestamp: e.at, message: e.message, logStreamName: STREAM })) })));
  };
  const page = (to = END, over = {}) => readLogPage(client(), { targets, from: FROM, to, limit: 100, ...over }, new AbortController().signal);
  const shown = (lines: { message: string }[]) => lines.map((l) => l.message);

  it("masks exactly the key's lines wherever the read begins, and none of its neighbours", async () => {
    const all = ["before 1\n", "before 2\n", ...KEY, "after 1\n", "ERROR after 2\n"];
    for (let first = 0; first < all.length; first++) {
      serveAll(all.map((message, i) => ({ at: EDGE - first + i, message })));
      const { lines } = await readLogPage(client(), { targets, from: EDGE, to: END, limit: 100 }, new AbortController().signal);
      const expected = [["before 1"], ["before 2"], ...KEY.map(() => [expect.stringContaining("[REDACTED PRIVATE KEY]")]), ["after 1"], ["ERROR after 2"]].flat();
      expect(shown(lines).reverse()).toEqual(expected.slice(first));
    }
  });

  it("finds a key's first line far back, and page by page shows none of it", async () => {
    serveAll([KEY[0], ...Array.from({ length: 150 }, (_, i) => `[api] CANARY${i}\n`), KEY[3], ...Array.from({ length: 50 }, (_, i) => `line ${i}\n`)].map((message, i) => ({ at: EDGE - 60_000 + i, message })));
    const seen: string[] = [];
    let cursor: string | undefined;
    do { const p = await page(END, { limit: 40, cursor }); seen.push(...shown(p.lines)); cursor = p.nextCursor ?? undefined; } while (cursor);
    expect(seen).toHaveLength(202);
    expect(seen.slice(0, 50)).toEqual(Array.from({ length: 50 }, (_, i) => `line ${49 - i}`));
    expect(seen.join("\n")).not.toContain("CANARY");
  });

  it("shows a line the log driver cut once, on the page its first half is on", async () => {
    serveAll([{ at: EDGE - 1, message: `head ${"x ".repeat(8000)}DATABASE_URL=postgres://app:${CANARY.dbUrlPassword.slice(0, 3)}` }, { at: EDGE, message: `${CANARY.dbUrlPassword.slice(3)}@db/app\n` }, { at: EDGE + 1, message: "next\n" }]);
    expect(shown((await page(END, { from: EDGE })).lines)).toEqual(["next"]);
    const whole = shown((await page()).lines);
    expect(whole).toHaveLength(2);
    expect(whole[1]).toMatch(/^head /);
    expect(whole.join("\n")).not.toContain(CANARY.dbUrlPassword.slice(3));
  });

  it.each([
    ["is refused", () => logs.on(GetLogEventsCommand).rejects(Object.assign(new Error("no"), { name: "AccessDeniedException" }))],
    ["has more than it may read", () => logs.on(GetLogEventsCommand).callsFake(() => ({ events: [], nextBackwardToken: `b/${Math.random()}` }))],
  ])("when it %s, masks lines until a last line settles it, and keeps their level", async (_, set) => {
    serve(["[api] CANARYBODY\n", "ERROR CANARY failed\n", KEY[3], "visible\n"].map((message, i) => ({ at: EDGE + i, message })));
    set();
    const { lines } = await page();
    expect(lines.map((l) => l.level)).toEqual(["info", "info", "error", "info"]);
    expect(shown(lines)[0]).toBe("visible");
    for (const m of shown(lines).slice(1)) expect(m).toContain("could not read the lines before this one");
    expect(JSON.stringify(lines)).not.toContain("CANARY");
    expect((await page(END, { warnOnly: true })).lines).toHaveLength(1);
  });

  it("asks only for the streams whose lines it shows, a few times each", async () => {
    const events = Array.from({ length: 300 }, (_, i) => ({ timestamp: EDGE + i, message: `n${i}\n`, logStreamName: `s/web/${i < 150 ? "old" : "new"}`, eventId: `e${i}` }));
    logs.on(FilterLogEventsCommand).callsFake((q) => ({ events: events.filter((e) => e.timestamp >= q.startTime && e.timestamp <= q.endTime) }));
    logs.on(GetLogEventsCommand).callsFake(getLogEvents(streamsOf({ [targets[0].group]: events })));
    const { lines } = await page();
    expect(shown(lines)).toEqual(Array.from({ length: 100 }, (_, i) => `n${299 - i}`));
    const asked = logs.commandCalls(GetLogEventsCommand).map((c) => c.args[0].input.logStreamName);
    expect(new Set(asked)).toEqual(new Set(["s/web/new"]));
    expect(asked.length).toBeLessThanOrEqual(4);
  });
});
