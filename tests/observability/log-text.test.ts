/** Log text: controls, markup, credential shapes, and secrets a transport cut in two. All secrets are fake. */
import { describe, expect, it } from "vitest";
import { KeyBlockMask, cleanLogText, joinSplitEvents, maskAcross, neutralizeControls } from "@/lib/observability/log-text";
import { CANARY } from "./_fixtures";

const SPLIT = {
  awsKeyId: `using ${CANARY.awsKeyId} for push`,
  awsSecret: `AWS_SECRET_ACCESS_KEY=${CANARY.awsSecret} docker build`,
  jwt: `sent ${CANARY.jwt} upstream`,
  bearer: `Authorization: Bearer ${CANARY.bearer} ok`,
  github: `git clone with ${CANARY.githubToken} done`,
  url: `DATABASE_URL postgres://app:${CANARY.dbUrlPassword}@db.internal:5432/app ready`,
};
const SECRETS = [CANARY.awsKeyId, CANARY.awsSecret, CANARY.jwt.split(".")[2], CANARY.bearer, CANARY.githubToken, CANARY.dbUrlPassword];

describe("credentials split across events", () => {
  it.each(Object.entries(SPLIT))("%s: cut at every position, no fragment longer than 7 characters survives", (name, text) => {
    const secret = SECRETS[Object.keys(SPLIT).indexOf(name)];
    for (let cut = 1; cut < text.length; cut++) {
      const events = [{ message: text.slice(0, cut) }, { message: `${text.slice(cut)}\n` }];
      const shown = joinSplitEvents(events, (e) => !e.message.endsWith("\n")).map((e) => cleanLogText(e.message)).join("");
      for (let i = 0; i + 8 <= secret.length; i++) expect(shown, `cut at ${cut}`).not.toContain(secret.slice(i, i + 8));
    }
  });

  it("masks both halves when the joined run is too long to keep whole", () => {
    const [a, b] = maskAcross(`${"x ".repeat(40_000)}token ${CANARY.jwt.slice(0, 60)}`, `${CANARY.jwt.slice(60)} next`);
    expect(a.slice(-40) + b).not.toContain(CANARY.jwt.slice(50, 60));
    expect(b).not.toContain(CANARY.jwt.slice(-20));
    expect(b).toContain(" next");
  });

  it("leaves two complete lines alone, even when the first ends in a masked value", () => {
    const events = [{ message: "password=abc\n" }, { message: "INFO started\n" }];
    expect(joinSplitEvents(events, (e) => !e.message.endsWith("\n"))).toEqual(events);
    expect(maskAcross("took 12ms ", `${CANARY.awsKeyId} used`)[1]).toContain(CANARY.awsKeyId); // masked later by itself, not by the boundary
  });
});

describe("private keys printed one line at a time", () => {
  const body = ["-----BEGIN RSA PRIVATE KEY-----", "MIIEowIBAAKCAQEACANARYKEYBODYCANARYKEYBODY", "c2hvcnQ=", "-----END RSA PRIVATE KEY----- done"];
  it("masks every line, and resumes in the middle from the stored state", () => {
    const first = new KeyBlockMask();
    const out = body.slice(0, 2).map((l) => first.apply(l));
    const second = new KeyBlockMask(first.state);
    out.push(...body.slice(2).map((l) => second.apply(l)));
    expect(out.join("\n")).not.toMatch(/CANARY|c2hvcnQ/);
    expect(out.at(-1)).toContain("done");
    expect(second.apply("next line")).toBe("next line");
  });
  it("does not swallow a one-line key's neighbours, and gives up on a block with no end", () => {
    const m = new KeyBlockMask();
    m.apply("-----BEGIN PRIVATE KEY-----");
    for (let i = 0; i < 200; i++) m.apply("x");
    expect(m.apply("visible again")).toBe("visible again");
  });
  it("follows a second key in the same event, and one that starts inside an unfinished one", () => {
    const m = new KeyBlockMask();
    expect(m.apply(`${body[0]}\nCANARY1\n${body[0].replace("BEGIN", "END")}\nok\n${body[0]}\nCANARY2`)).toBe("[REDACTED PRIVATE KEY]\nok\n[REDACTED PRIVATE KEY]");
    expect(m.apply("CANARY3")).not.toContain("CANARY");
    for (let i = 0; i < 150; i++) m.apply("x");
    m.apply(body[0]);
    for (let i = 0; i < 199; i++) m.apply("x");
    expect(m.apply("CANARY4")).not.toContain("CANARY");
    expect(m.apply("visible again")).toBe("visible again");
  });
  it("masks from the start when what came before is unread, until a key's last line or 200 lines", () => {
    const m = new KeyBlockMask(0, true);
    expect(m.apply("CANARY")).toContain("could not read the lines before");
    expect(m.apply(`CANARY${body[3]}`)).toMatch(/could not read.* done$/);
    expect(m.apply("visible")).toBe("visible");
    const n = new KeyBlockMask(0, true);
    for (let i = 0; i < 200; i++) expect(n.apply("CANARY")).not.toContain("CANARY");
    expect(n.apply("visible")).toBe("visible");
  });
  it("finds a key whose first line is cut between two pieces, and keeps masking a credential longer than a piece", () => {
    const filler = "x ".repeat(33_000), m = new KeyBlockMask();
    const [a, b] = joinSplitEvents([{ message: `${filler}${body[0].slice(0, 15)}` }, { message: `${body[0].slice(15)}\nCANARY` }], () => true);
    expect(m.apply(a.message) + m.apply(b.message)).not.toContain("CANARY");
    const secret = `ghp_${"aB3dE5fG7h".repeat(4)}`;
    const pieces = joinSplitEvents([{ message: `${filler}${secret.slice(0, 20)}` }, { message: secret.slice(20) }, { message: "CANARY done" }], () => true);
    expect(pieces.map((p) => p.message).join("\n")).not.toMatch(/CANARY|E5fG7haB3/);
    expect(pieces.at(-1)!.message).toMatch(/ done$/);
  });
  it("masks a bare base64 key line but not a sha256 digest", () => {
    expect(cleanLogText("MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj")).toContain("REDACTED");
    const digest = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
    expect(cleanLogText(digest)).toBe(digest);
  });
});

describe("control characters and markup", () => {
  it("removes terminal sequences, including OSC 8 hyperlinks, and shows other invisible characters", () => {
    expect(neutralizeControls("\u001b[31mred\u001b[0m")).toBe("red");
    expect(neutralizeControls("\u001b]8;;https://evil.test\u001b\\click\u001b]8;;\u001b\\")).toBe("click");
    expect(neutralizeControls("a\u0000b\u0008c\u202ed\u200be")).toBe("a\\u{0}b\\u{8}c\\u{202e}d\\u{200b}e");
    expect(neutralizeControls("one\r\ntwo\rthree\tx")).toBe("one\ntwo\nthree\tx");
  });
  it("does not let a terminal sequence hide a credential from the patterns", () => {
    const hidden = `${CANARY.awsKeyId.slice(0, 8)}\u001b[0m${CANARY.awsKeyId.slice(8)}`;
    expect(cleanLogText(hidden)).not.toContain(CANARY.awsKeyId.slice(4, 12));
  });
  it("keeps markup as plain text and bounds the line", () => {
    expect(cleanLogText("<script>alert(1)</script>")).toBe("<script>alert(1)</script>");
    expect(Buffer.byteLength(cleanLogText("é".repeat(5000)))).toBeLessThanOrEqual(2048);
  });
});
