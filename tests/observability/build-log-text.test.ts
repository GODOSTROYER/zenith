import { describe, expect, it } from "vitest";
import type { BuildLogPosition } from "@/lib/domain/types";
import { BuildLogText, type BuildEvent } from "@/lib/observability/build-log-text";

const T = Date.parse("2026-12-20T12:00:00.000Z");
const START: BuildLogPosition = { build: "b", service: "container_service/api", at: 0, skip: 0, mask: 0, rows: 0, bytes: 0, phase: "head" };
const ev = (ms: number, message: string): BuildEvent => ({ timestamp: T + ms, message });
const all = (events: BuildEvent[], from = START, final = true) => { const t = new BuildLogText(from); t.push(events); return t.take(final); };
const text = (events: BuildEvent[]) => all(events).map((l) => l.line);
// Shapes only; none was ever issued. Assembled here so no scanner mistakes this file for a leak.
const AWS_KEY = "AKIA" + "Q7ZT4NB2XW9KLM3P";
const GITHUB = "ghp_" + "aB3dE5fG7hJ9kL1mN2pQ4rS6tU8vW0xY1z2A";
const KEY_LINES = ["-----BEGIN RSA PRIVATE KEY-----", "MIIEowIBAAKCAQEAx7Zk2Yw9QmP4sT8vB1nD6fH3jL5rC0eG2iK4oN7uX9aSdWqE", "b1C2d3E4f5G6h7==", "-----END RSA PRIVATE KEY-----"];

describe("lines from CodeBuild events", () => {
  it("joins a line cut between events and splits an event that holds several", () => {
    expect(text([ev(0, "one\ntw"), ev(5, "o\nthree\n"), ev(9, "end")])).toEqual(["one", "two", "three", "end"]);
  });
  it("holds back an unfinished last line until the build is over", () => {
    expect(all([ev(0, "one\npart")], START, false).map((l) => l.line)).toEqual(["one"]);
  });
  it("treats each event as a line when the stream marks no line ends", () => {
    expect(text([ev(0, "one"), ev(0, "two"), ev(1, "three")])).toEqual(["one", "two", "three"]);
  });

  it("resumes at any line, at any split of the stream, with nothing twice and nothing missing", () => {
    const events = [ev(0, "a\nb\n"), ev(0, "c"), ev(0, "d\n"), ev(1, "e\n\nf\n"), ev(1, "g\n"), ev(7, "h"), ev(7, "i\nj\n")];
    const whole = all(events);
    expect(whole.map((l) => l.line)).toEqual(["a", "b", "cd", "e", "f", "g", "hi", "j"]);
    for (let seen = 0; seen <= events.length; seen++) {
      const first = all(events.slice(0, seen), START, false);
      // The process dies after recording any number of those lines.
      for (let kept = 0; kept <= first.length; kept++) {
        const from = kept ? first[kept - 1].src : START;
        const rest = all(events.filter((e) => e.timestamp >= from.at), from);
        expect([...first.slice(0, kept), ...rest].map((l) => l.line)).toEqual(whole.map((l) => l.line));
        expect(rest.at(-1)?.src ?? from).toEqual(whole.at(-1)!.src);
      }
    }
  });

  it("masks a credential split between events at every position", () => {
    for (const secret of [AWS_KEY, GITHUB]) {
      const line = `+ export TOKEN=${secret} done\n`;
      for (let i = 1; i < line.length; i++) {
        const out = text([ev(0, line.slice(0, i)), ev(3, line.slice(i))]).join("\n");
        expect(out).not.toContain(secret.slice(4, 14));
        expect(out).not.toContain(secret.slice(-10));
      }
    }
  });

  it("masks a private key printed line by line, also when the collector restarts inside it", () => {
    const events = [ev(0, "cat key\n"), ...KEY_LINES.map((l, i) => ev(i + 1, `${l}\n`)), ev(9, "after\n")];
    const lines = all(events);
    for (let kept = 1; kept <= lines.length; kept++) {
      const from = lines[kept - 1].src;
      const shown = [...lines.slice(0, kept), ...all(events.filter((e) => e.timestamp >= from.at), from)].map((l) => l.line);
      expect(shown.join("\n")).not.toMatch(/MIIEow|b1C2d3E4/);
      expect(shown.at(-1)).toBe("after");
      expect(shown).toHaveLength(6);
    }
  });

  it("shows an overlong line cut, skips the rest of it, and carries on after it", () => {
    const events = [ev(0, "x".repeat(200_000)), ev(1, "y".repeat(200_000)), ev(2, "z".repeat(50_000)), ev(3, "zz\nnext\n")];
    const lines = all(events);
    expect(lines).toHaveLength(2);
    expect(Buffer.byteLength(lines[0].line)).toBeLessThanOrEqual(2003);
    expect(lines[1].line).toBe("next");
    expect(all(events.slice(1), lines[0].src).map((l) => l.line)).toEqual(["next"]);
  });

  it("drops terminal sequences and shows other control characters instead of obeying them", () => {
    expect(text([ev(0, "\u001b[31mred\u001b[0m \u202egnp\u0007\n")])).toEqual(["red \\u{202e}gnp\\u{7}"]);
    expect(text([ev(0, "\u001b]8;;https://evil.test\u0007click\u001b]8;;\u0007 <b>x</b>\n")])).toEqual(["click <b>x</b>"]);
  });

  /** Every way the same stream can reach the collector: in any chunks, with a restart after any recorded line. */
  const everyWay = (events: BuildEvent[], check: (shown: string) => void) => {
    for (let cut = 0; cut <= events.length; cut++) {
      const chunked = new BuildLogText(START);
      chunked.push(events.slice(0, cut)); chunked.push(events.slice(cut));
      check(chunked.take(true).map((l) => l.line).join("\n"));
      const first = all(events.slice(0, cut), START, false);
      for (let kept = 1; kept <= first.length; kept++) {
        const from = first[kept - 1].src;
        check([...first.slice(0, kept), ...all(events.filter((e) => e.timestamp >= from.at), from)].map((l) => l.line).join("\n"));
      }
    }
  };
  it("masks a key and a split credential whatever the chunks and restarts, with and without line ends", () => {
    const secret = (shown: string) => { expect(shown).not.toMatch(/MIIEow|b1C2d3E4/); expect(shown).not.toContain(GITHUB.slice(-10)); expect(shown).not.toContain(GITHUB.slice(4, 14)); };
    const coloured = KEY_LINES.map((l) => `[api] ${l.replace("RSA PRIVATE", "RSA \u001b[0mPRIVATE")}`);
    for (const end of ["\n", ""]) everyWay([ev(0, `start${end}`), ...coloured.map((l, i) => ev(i + 1, `${l}${end}`)), ev(8, `token ${GITHUB.slice(0, 20)}`), ev(9, `${GITHUB.slice(20)} done${end}`), ev(10, `after${end}`)], secret);
    everyWay([ev(0, "start\n"), ev(1, `token ${GITHUB.slice(0, 8)}`), ev(2, GITHUB.slice(8, 18)), ev(3, GITHUB.slice(18, 28)), ev(4, `${GITHUB.slice(28)} done\n`)], (shown) => { secret(shown); expect(shown).toContain("start"); });
  });
  it("notices a key that begins in the part of an overlong line it skips", () => {
    expect(text([ev(0, "x".repeat(300_000)), ev(1, `yy ${KEY_LINES[0]}\n`), ...KEY_LINES.slice(1).map((l, i) => ev(2 + i, `${l}\n`)), ev(9, "after\n")]).join("\n")).not.toMatch(/MIIEow|b1C2d3E4/);
  });
});
