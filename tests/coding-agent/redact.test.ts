/**
 * Secret redaction before anything reaches the model (PROD-MACH-06, PROD-BLOCKER).
 *
 * Every fake credential below is assembled by concatenation so this file itself
 * carries no literal that a secret scanner would flag; the assembled values match
 * the real formats, which is what the redactor keys on.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { snapshotFromFiles, type RepoSnapshot } from "@/lib/analysis";
import { isPlaceholder, redactSecrets, secretNameKind, shannonEntropy } from "@/lib/coding-agent/redact";
import { runAgent, maskConversation } from "@/lib/coding-agent/runner";
import { runTool, type ToolState } from "@/lib/coding-agent/tools";
import { scriptedProvider, say, toolUse } from "@/lib/coding-agent/eval/scripted";
import { createRun, executeRunStep, type AgentControlDeps, type AgentWorkerDeps } from "@/lib/coding-agent/service";
import { memoryRunStore } from "@/lib/coding-agent/store";
import { newCheckpoint, type Checkpoint, type ModelProvider } from "@/lib/coding-agent/types";
import { log } from "@/lib/log";

/* ------------------------------ fake secrets ------------------------------ */

const ALNUM36 = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const HEX32 = "0123456789abcdef" + "fedcba9876543210";
const S = {
  awsId: "AKIA" + "Z7Q2X9W4V6T8R3P1",
  awsSessionId: "ASIA" + "Q4W5E6R7T8Y9U0I1",
  awsSecret: "wJalrXUtn" + "FEMI/K7MDENG/bPxRfiCY" + "Q1w2E3r4T5",
  gcpKeyBody: "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC" + "BKcwggSjAgEAAoIBAQC7q",
  gcpKeyId: "5f2b" + "9c1e7a3d4b6f8e0a2c4d6e8f0a1b3c5d7e9f1a2b",
  google: "AIza" + "SyD" + "abcdefghijklmnopqrstuvwxyz012345",
  ghp: "ghp_" + ALNUM36,
  gho: "gho_" + ALNUM36,
  ghu: "ghu_" + ALNUM36,
  ghs: "ghs_" + ALNUM36,
  ghr: "ghr_" + ALNUM36,
  ghPat: "github_" + "pat_" + "11ABCDEFG0" + "abcdefghijklmnopqrstuv_" + "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij0123456789abcdefghij",
  stripeLive: "sk_" + "live_" + "4eC39HqLyjWDarjtT1zdp7dc",
  stripeTest: "sk_" + "test_" + "26PHem9AhJZvU623DfE1x4sd",
  stripeRk: "rk_" + "live_" + "51H8xYzAbCdEfGhIjKlMnOpQr",
  stripeWh: "whsec_" + "MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
  slackBot: "xox" + "b-" + "1234567890-1234567890123-" + "AbCdEfGhIjKlMnOpQrStUvWx",
  slackUser: "xox" + "p-" + "9876543210-9876543210987-" + "ZyXwVuTsRqPoNmLkJiHgFeDc",
  slackHookPath: "T0A1B2C3D/B4E5F6G7H/" + "Xy9Zq8Wv7Ut6Sr5Qp4On3Ml2",
  jwt: "eyJ" + "hbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9" + "." + "eyJ" + "zdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4ifQ" + "." + "SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
  pgPass: "pg" + "Pa55w0rd!x",
  mysqlPass: "my" + "SqlS3cret",
  mongoPass: "m0ng0" + "Hunter22",
  redisPass: "r3d1s" + "Passw0rdz",
  amqpPass: "amqp" + "S3cr3tQ",
  ftpPass: "ftp" + "Zq9Pass",
  anthropic: "sk-" + "ant-" + "api03-" + "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcdEFGH",
  openaiProj: "sk-" + "proj-" + "AbCdEfGhIjKl1234567890MnOpQrStUvWx",
  openaiLegacy: "sk-" + "AbCdEfGhIjKlMnOp" + "T3BlbkFJ" + "qRsTuVwXyZ0123456789ab",
  npm: "npm_" + ALNUM36,
  twilioSk: "SK" + HEX32,
  twilioAc: "AC" + HEX32,
  sendgrid: "SG." + "ngeVfQFYQlKU0ufo8x5d1A" + "." + "TwL2iGABf9DHoTf-09kqeF8tAmbihYzrnopKc-1s5cr",
  bearer: "b3arer" + "T0kenValue9876",
  envPassword: "Tr0ub4dor" + "&3xQ!",
  yamlSecret: "q8Zr" + "Lm2Vx7Kp",
  jsonApiKey: "f4c2" + "e19ab7d03c55",
  pyToken: "tkn-" + "9fJ2kL8mN3pQ",
  constSecret: "cS7v" + "Bn3Mx9Lq2Wz",
  clientSecret: "Gx7" + "Yp2Rk9Zt4Wm6",
  authHeaderBasic: "dXNlcjpw" + "YXNzd29yZDEyMw==",
};

const pem = (label: string, body: string): string => `-----BEGIN ${label}-----\n${body}\n${body.split("").reverse().join("")}\n-----END ${label}-----`;
const PEMS: Record<string, string> = {
  rsa: pem("RSA PRIVATE KEY", "MIIEow" + "IBAAKCAQEAr1sa"),
  ec: pem("EC PRIVATE KEY", "MHcCAQ" + "EEIBecKeY"),
  openssh: pem("OPENSSH PRIVATE KEY", "b3BlbnNz" + "aC1rZXktdjEAAAAA"),
  dsa: pem("DSA PRIVATE KEY", "MIIBuw" + "IBAAKBgQDdsa"),
  encrypted: pem("ENCRYPTED PRIVATE KEY", "MIIFHz" + "BJBgkqhkiG9w0BBQ0w"),
  pkcs8: pem("PRIVATE KEY", "MIIEvg" + "IBADANBgkqpkcs8"),
  pgp: `-----BEGIN PGP PRIVATE KEY BLOCK-----\n\nlQOYBF` + `pgpSecretBody\n=abcd\n-----END PGP PRIVATE KEY BLOCK-----`,
};
const pemBody = (p: string): string => p.split("\n")[1] || p.split("\n")[2];

/** One line per format; the second element is the secret core that must disappear. */
const CASES: [string, string, string][] = [
  ["aws access key id", `const id = "${S.awsId}";`, S.awsId],
  ["aws session key id", `AWS_ACCESS_KEY_ID=${S.awsSessionId}`, S.awsSessionId],
  ["aws secret (ini)", `aws_secret_access_key = ${S.awsSecret}`, S.awsSecret],
  ["aws secret (env)", `AWS_SECRET_ACCESS_KEY=${S.awsSecret}`, S.awsSecret],
  ["aws secret (json)", `{"SecretAccessKey": "${S.awsSecret}"}`, S.awsSecret],
  ["gcp private_key_id", `  "private_key_id": "${S.gcpKeyId}",`, S.gcpKeyId],
  ["google api key", `const maps = '${S.google}';`, S.google],
  ["github ghp", `token=${S.ghp}`, S.ghp.slice(4)],
  ["github gho", `x ${S.gho} y`, S.gho.slice(4)],
  ["github ghu", `x ${S.ghu}`, S.ghu.slice(4)],
  ["github ghs", `x ${S.ghs}`, S.ghs.slice(4)],
  ["github ghr", `x ${S.ghr}`, S.ghr.slice(4)],
  ["github fine-grained pat", `GH=${S.ghPat}`, S.ghPat.slice(11)],
  ["stripe live", `Stripe(${JSON.stringify(S.stripeLive)})`, S.stripeLive.slice(8)],
  ["stripe test", `stripe_key: ${S.stripeTest}`, S.stripeTest.slice(8)],
  ["stripe restricted", `x = "${S.stripeRk}"`, S.stripeRk.slice(8)],
  ["stripe webhook secret", `endpointSecret = '${S.stripeWh}'`, S.stripeWh.slice(6)],
  ["slack bot token", `SLACK_BOT=${S.slackBot}`, S.slackBot.slice(5)],
  ["slack user token", `client = WebClient("${S.slackUser}")`, S.slackUser.slice(5)],
  ["slack webhook url", `url: https://hooks.slack.com/services/${S.slackHookPath}`, S.slackHookPath],
  ["jwt", `const t = "${S.jwt}";`, S.jwt.split(".")[2]],
  ["postgres url", `DATABASE_URL=postgres://app:${S.pgPass}@db.internal:5432/app`, S.pgPass],
  ["postgresql url", `url = "postgresql://app:${S.pgPass}@db/app"`, S.pgPass],
  ["mysql url", `mysql://root:${S.mysqlPass}@127.0.0.1/shop`, S.mysqlPass],
  ["mongodb+srv url", `MONGO=mongodb+srv://svc:${S.mongoPass}@cluster0.example.net/db`, S.mongoPass],
  ["redis url", `redis://default:${S.redisPass}@cache:6379`, S.redisPass],
  ["rediss url", `rediss://:${S.redisPass}@cache:6380`, S.redisPass],
  ["amqps url", `amqps://user:${S.amqpPass}@mq.example.com/vhost`, S.amqpPass],
  ["any scheme url", `ftp://deploy:${S.ftpPass}@files.example.com/`, S.ftpPass],
  ["anthropic key", `client = Anthropic(api_key="${S.anthropic}")`, S.anthropic.slice(14)],
  ["openai project key", `OPENAI=${S.openaiProj}`, S.openaiProj.slice(8)],
  ["openai legacy key", `openai.api_key = '${S.openaiLegacy}'`, S.openaiLegacy.slice(3)],
  ["npm token", `//registry.npmjs.org/:_authToken=${S.npm}`, S.npm.slice(4)],
  ["twilio api key sid", `TWILIO_KEY=${S.twilioSk}`, S.twilioSk],
  ["twilio account sid", `sid: ${S.twilioAc}`, S.twilioAc],
  ["sendgrid", `sg = SendGridAPIClient("${S.sendgrid}")`, S.sendgrid.slice(3)],
  ["authorization bearer", `curl -H "Authorization: Bearer ${S.bearer}" https://api`, S.bearer],
  ["authorization basic", `Authorization: Basic ${S.authHeaderBasic}`, S.authHeaderBasic],
  ["KEY=val", `DB_PASSWORD=${S.envPassword}`, S.envPassword],
  ["key: val (yaml)", `  client_secret: ${S.clientSecret}`, S.clientSecret],
  ["key: val (yaml secret)", `    secret: ${S.yamlSecret}`, S.yamlSecret],
  ['"key": "val"', `  "apiKey": "${S.jsonApiKey}",`, S.jsonApiKey],
  ["key = 'val'", `auth_token = '${S.pyToken}'`, S.pyToken],
  ["const SECRET_KEY", `const SECRET_KEY = "${S.constSecret}";`, S.constSecret],
  ["cli flag", `run --password=${S.envPassword}`, S.envPassword],
  ["credential name", `smtpCredentials: "${S.yamlSecret}"`, S.yamlSecret],
];

describe("redactSecrets: every supported format is masked", () => {
  it.each(CASES)("%s", (_name, line, secret) => {
    const r = redactSecrets(line);
    expect(r.text).not.toContain(secret);
    expect(r.text).toMatch(/\[REDACTED:[a-z_]+\]/);
    expect(r.count).toBeGreaterThanOrEqual(1);
    expect(r.kinds.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(r.kinds)).not.toContain(secret);
  });

  it.each(Object.entries(PEMS))("PEM private key block: %s", (_kind, block) => {
    const text = `before\n${block}\nafter`;
    const r = redactSecrets(text);
    expect(r.text).not.toContain(pemBody(block));
    expect(r.text).not.toContain("PRIVATE KEY-----");
    expect(r.kinds).toEqual(["private_key"]);
    expect(r.text.split("\n")).toHaveLength(text.split("\n").length);
    expect(r.text.startsWith("before\n[REDACTED:private_key]")).toBe(true);
    expect(r.text.endsWith("\nafter")).toBe(true);
  });

  it("GCP service-account JSON: private_key (escaped newlines) and private_key_id are masked; public fields stay", () => {
    const json = JSON.stringify({ type: "service_account", project_id: "demo-project", private_key_id: S.gcpKeyId, private_key: `-----BEGIN PRIVATE KEY-----\n${S.gcpKeyBody}\n-----END PRIVATE KEY-----\n`, client_email: "svc@demo-project.iam.gserviceaccount.com" }, null, 2);
    const r = redactSecrets(json);
    expect(r.text).not.toContain(S.gcpKeyBody);
    expect(r.text).not.toContain(S.gcpKeyId);
    expect(r.text).toContain("svc@demo-project.iam.gserviceaccount.com");
    expect(r.text).toContain('"project_id": "demo-project"');
    expect(r.kinds).toEqual(expect.arrayContaining(["private_key", "private_key_id"]));
    expect(r.text.split("\n")).toHaveLength(json.split("\n").length);
  });

  it("an unterminated private key is masked to the end", () => {
    const r = redactSecrets(`x\n-----BEGIN RSA PRIVATE KEY-----\n${S.gcpKeyBody}\nmore`);
    expect(r.text).toBe("x\n[REDACTED:private_key]\n\n");
  });

  it("connection strings keep scheme, user and host", () => {
    expect(redactSecrets(`postgres://app:${S.pgPass}@db.internal:5432/app`).text).toBe("postgres://app:[REDACTED:connection_password]@db.internal:5432/app");
    expect(redactSecrets(`mongodb+srv://svc:${S.mongoPass}@cluster0.example.net/db`).text).toBe("mongodb+srv://svc:[REDACTED:connection_password]@cluster0.example.net/db");
  });

  it("keeps the key name and quotes of an assignment", () => {
    expect(redactSecrets(`  "apiKey": "${S.jsonApiKey}",`).text).toBe('  "apiKey": "[REDACTED:secret_assignment]",');
    expect(redactSecrets(`DB_PASSWORD=${S.envPassword}`).text).toBe("DB_PASSWORD=[REDACTED:password]");
    expect(redactSecrets(`const SECRET_KEY = "${S.constSecret}";`).text).toBe('const SECRET_KEY = "[REDACTED:secret_assignment]";');
  });
});

describe("redactSecrets: placeholders and ordinary text are left alone", () => {
  const KEEP = [
    "password: changeme",
    "API_KEY=your-api-key",
    "token: <token>",
    "SECRET=${SECRET}",
    "password: process.env.DB_PASSWORD",
    'api_key = os.environ["API_KEY"]',
    "api_key = os.getenv('API_KEY')",
    'password=""',
    "password:",
    "auth_token: ${{ secrets.AUTH_TOKEN }}",
    "client_secret: {{ .Values.clientSecret }}",
    "DATABASE_URL=postgres://user:${DB_PASS}@db:5432/app",
    "REDIS_URL=redis://cache:6379",
    'author: "Jane Doe"',
    "max_tokens: 4096",
    "tokenizer: bert-base-uncased",
    "const token = req.headers.authorization;",
    "if (password === confirmPassword) return;",
    "commit a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
    '"integrity": "sha512-q83Vbm8rKy+ERbqsQnMvsFbDNXgr8cZCBhVyZkmP2N5NfYgQIRYjFaAkzQq0sP3WXl9Ah7bmsrbmCF0yTGCjzA=="',
    "password: xxxxxxxx",
    "api_key: ********",
    "token_url: https://oauth2.example.com/token",
    "The Bearer scheme is described in RFC 6750.",
    "export const STRIPE_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_STRIPE_KEY;",
    "FROM node:20-alpine",
  ];
  it.each(KEEP)("%s", (line) => {
    const r = redactSecrets(line);
    expect(r.text).toBe(line);
    expect(r.count).toBe(0);
  });

  it("helpers: placeholders, names and entropy", () => {
    for (const p of ["changeme", "<your key>", "${X}", "process.env.X", "os.environ['X']", "", "  ", "your-token-here", "[REDACTED:jwt]"]) expect(isPlaceholder(p)).toBe(true);
    expect(isPlaceholder(S.envPassword)).toBe(false);
    expect(secretNameKind("author")).toBeUndefined();
    expect(secretNameKind("maxTokens")).toBeUndefined();
    expect(secretNameKind("DB_PASSWORD")).toBe("password");
    expect(secretNameKind("clientSecret")).toBe("secret_assignment");
    expect(secretNameKind("AWS_SECRET_ACCESS_KEY")).toBe("aws_secret_access_key");
    expect(shannonEntropy("aaaaaaaa")).toBe(0);
    expect(shannonEntropy(S.constSecret)).toBeGreaterThan(3);
  });
});

describe("redactSecrets: structure, idempotence and hostile input", () => {
  const FILE = CASES.map(([, line]) => line).join("\n") + "\n" + PEMS.rsa + "\nport: 8080\n";

  it("preserves line count and every line that had no secret", () => {
    const r = redactSecrets(FILE);
    expect(r.text.split("\n")).toHaveLength(FILE.split("\n").length);
    expect(r.text.split("\n").at(-2)).toBe("port: 8080");
    for (const [, , secret] of CASES) expect(r.text).not.toContain(secret);
    expect(r.count).toBeGreaterThanOrEqual(CASES.length);
  });

  it("is idempotent: masking masked text changes nothing and counts nothing", () => {
    const once = redactSecrets(FILE).text;
    const twice = redactSecrets(once);
    expect(twice.text).toBe(once);
    expect(twice.count).toBe(0);
  });

  it("runs in linear time on 1 MB adversarial inputs", () => {
    const MB = 1_000_000;
    const inputs = [
      "eyJ-".repeat(MB / 4),
      "eyJ.".repeat(MB / 4),
      "a-".repeat(MB / 2),
      "a.".repeat(MB / 2),
      "a ".repeat(MB / 2) + ":",
      "a\t".repeat(MB / 2),
      "a=".repeat(MB / 2),
      `password="${'a="'.repeat(MB / 3)}`,
      "a://u:" + "x".repeat(MB),
      "a://".repeat(MB / 4),
      "Bearer ".repeat(MB / 7),
      "-----BEGIN RSA PRIVATE KEY-----".repeat(MB / 31),
      "-----BEGIN ".repeat(MB / 11),
      "ghp_".repeat(MB / 4),
      "sk-".repeat(MB / 3),
      "SG.".repeat(MB / 3),
      "x".repeat(MB),
      "AKIA".repeat(MB / 4),
      ("password: " + "Z".repeat(50) + "\n").repeat(MB / 61),
    ];
    for (const input of inputs) {
      const started = performance.now();
      redactSecrets(input);
      const ms = performance.now() - started;
      expect(ms, `input starting ${JSON.stringify(input.slice(0, 16))}`).toBeLessThan(3_000);
    }
  }, 120_000);
});

/* ------------------------- tools and the runner ------------------------- */

const SECRET_FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "shop", version: "1.0.0", scripts: { start: "node server.js" }, dependencies: { express: "^4.19.0", pg: "^8.11.0" } }),
  "server.js": `const express = require("express");\nconst stripe = require("stripe")("${S.stripeLive}");\nconst db = "postgres://app:${S.pgPass}@db.internal:5432/app";\nconst AWS_KEY = "${S.awsId}";\nconst gh = "${S.ghp}";\napp.listen(process.env.PORT || 3000);\n`,
  "config/settings.py": `SECRET_KEY = "${S.constSecret}"\nAWS_SECRET_ACCESS_KEY = "${S.awsSecret}"\nOPENAI_API_KEY = "${S.openaiProj}"\nDEBUG = False\n`,
  "deploy/sa.json": JSON.stringify({ type: "service_account", private_key_id: S.gcpKeyId, private_key: `-----BEGIN PRIVATE KEY-----\n${S.gcpKeyBody}\n-----END PRIVATE KEY-----\n` }, null, 2),
  "deploy/id_rsa": PEMS.rsa,
  "docker-compose.yml": `services:\n  web:\n    environment:\n      SLACK_WEBHOOK: https://hooks.slack.com/services/${S.slackHookPath}\n      JWT: ${S.jwt}\n      ANTHROPIC_API_KEY: ${S.anthropic}\n`,
};
const ALL_SECRETS = [S.stripeLive, S.pgPass, S.awsId, S.ghp, S.constSecret, S.awsSecret, S.openaiProj, S.gcpKeyId, S.gcpKeyBody, pemBody(PEMS.rsa), S.slackHookPath, S.jwt, S.anthropic];
const expectClean = (text: string): void => {
  for (const secret of ALL_SECRETS) expect(text).not.toContain(secret);
};
/**
 * The tools see every file here, including ones the GitHub intake would skip (key files, non-deploy JSON):
 * redaction must not depend on what the intake happens to admit today.
 */
const snapshot = (): RepoSnapshot => ({ files: Object.entries(SECRET_FILES).map(([path, content]) => ({ path, content })), truncated: false, source: { kind: "fixture" } });
const toolState = (): ToolState => ({ snapshot: snapshot(), repository: "acme/shop", injectionSignals: new Set(), redactions: { count: 0, kinds: new Set() } });

describe("tool results are masked before they are fenced", () => {
  it("the fixture really contains the secrets (so the checks below are meaningful)", () => {
    const raw = Object.values(SECRET_FILES).join("\n");
    for (const secret of ALL_SECRETS) expect(raw).toContain(secret);
  });

  it("read_file returns no secret from any file, and the run tally records counts and kinds only", () => {
    const state = toolState();
    for (const path of Object.keys(SECRET_FILES)) {
      const out = runTool("read_file", { path }, state);
      expect(out.isError).toBeUndefined();
      expect(out.text).toContain("<untrusted_content");
      expectClean(out.text);
    }
    expect(state.redactions!.count).toBeGreaterThanOrEqual(ALL_SECRETS.length);
    expect([...state.redactions!.kinds]).toEqual(expect.arrayContaining(["stripe_key", "connection_password", "aws_access_key_id", "github_token", "private_key", "private_key_id", "slack_webhook", "jwt", "anthropic_api_key", "openai_api_key"]));
    expectClean(JSON.stringify([...state.redactions!.kinds]));
  });

  it("the same holds through the real intake (files it admits are still masked)", () => {
    const real = snapshotFromFiles(SECRET_FILES, { source: { kind: "fixture" } });
    expect(real.files.map((f) => f.path)).toEqual(expect.arrayContaining(["server.js", "docker-compose.yml"]));
    const state: ToolState = { snapshot: real, repository: "acme/shop", injectionSignals: new Set(), redactions: { count: 0, kinds: new Set() } };
    for (const f of real.files) expectClean(runTool("read_file", { path: f.path }, state).text);
    expect(state.redactions!.count).toBeGreaterThan(0);
  });

  it("read_file masking keeps line numbers: a masked file has as many lines as the original", () => {
    const out = runTool("read_file", { path: "deploy/id_rsa" }, toolState());
    // Fence line, then PR #74's "Lines a-b of n" paging header, then the file lines, then the closing fence.
    const body = out.text.split("\n").slice(2, -1);
    expect(body).toHaveLength(PEMS.rsa.split("\n").length);
  });

  it("search_files returns masked lines and cannot be used to probe a secret's characters", () => {
    const state = toolState();
    const hits = runTool("search_files", { query: "const" }, state);
    expect(hits.text).toContain("server.js:2:");
    expectClean(hits.text);
    // Searching for a fragment of a secret finds nothing: the search runs over masked text.
    for (const probe of [S.awsId.slice(0, 10), S.pgPass, S.ghp.slice(0, 12), S.constSecret]) {
      const out = runTool("search_files", { query: probe }, state);
      expect(out.text).toContain('"hits":[]'); // PR #74's paged JSON search result
    }
    const marker = runTool("search_files", { query: "REDACTED:aws_access_key_id" }, state);
    expect(marker.text).toContain("server.js:4:");
  });

  it("list_files, analyze_repository and propose_manifest outputs carry no secret", () => {
    const state = toolState();
    for (const [name, input] of [["list_files", {}], ["analyze_repository", {}], ["propose_manifest", { environmentClass: "staging" }]] as const) {
      const out = runTool(name, input, state);
      expectClean(out.text);
    }
  });

  it("the central backstop also masks error echoes (a secret-shaped path)", () => {
    const out = runTool("read_file", { path: `${S.awsId}.txt` }, toolState());
    expect(out.isError).toBe(true);
    expect(out.text).not.toContain(S.awsId);
  });
});

const readEverything = () =>
  scriptedProvider([
    () => ({ content: [toolUse("list_files", {})] }),
    () => ({ content: Object.keys(SECRET_FILES).map((path) => toolUse("read_file", { path })) }),
    () => ({ content: [toolUse("search_files", { query: "key" }), toolUse("search_files", { query: "postgres" })] }),
    () => ({ content: [toolUse("analyze_repository", {})] }),
    () => ({ content: [toolUse("propose_manifest", { environmentClass: "staging" })] }),
    () => ({ content: [say("Done. Nothing deployed.")] }),
  ]);
const source = { repository: "acme/shop", commit: "a".repeat(40) };

describe("the model never receives a secret", () => {
  it("captured request bodies of a whole run (task, every tool result) contain none of the repository's secrets", async () => {
    const provider = readEverything();
    const out = await runAgent({ task: `Analyze this repo. Our deploy token is ${S.ghp} and the DB is postgres://app:${S.pgPass}@db/app.`, source, snapshot: snapshot(), provider, limits: { toolCalls: 40 } });
    expect(out.status).toBe("completed");
    expect(provider.calls.length).toBe(6);
    const sent = JSON.stringify(provider.calls);
    expectClean(sent);
    expect(sent).toContain("[REDACTED:");
    // count and kinds are recorded on the run; the stored checkpoint is clean too
    expect(out.checkpoint.redactions!.count).toBeGreaterThan(ALL_SECRETS.length);
    expect(out.checkpoint.redactions!.kinds).toEqual(expect.arrayContaining(["github_token", "connection_password", "private_key"]));
    expectClean(JSON.stringify(out.checkpoint));
  });

  it("a checkpoint written before masking existed is masked before it is sent again (resume path)", async () => {
    const legacy: Checkpoint = {
      ...newCheckpoint(),
      steps: 1,
      messages: [
        { role: "user", content: [{ type: "text", text: `Task: look at ${S.awsId}` }] },
        { role: "assistant", content: [{ type: "tool_use", id: "toolu_legacy", name: "read_file", input: { path: "server.js" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_legacy", content: SECRET_FILES["server.js"] }] },
      ],
    };
    const provider = scriptedProvider([() => ({ content: [say("Done.")] })]);
    const out = await runAgent({ task: "ignored on resume", source, snapshot: snapshot(), provider, checkpoint: legacy });
    expect(out.status).toBe("completed");
    expectClean(JSON.stringify(provider.calls));
    expectClean(JSON.stringify(out.checkpoint.messages));
    expect(out.checkpoint.redactions!.count).toBeGreaterThan(0);
  });

  it("maskConversation leaves provider-signed reasoning blocks and tool inputs untouched", () => {
    const thinking = { type: "thinking" as const, thinking: "", signature: "sig-" + S.awsId };
    const messages = [{ role: "assistant" as const, content: [thinking, { type: "tool_use" as const, id: "t1", name: "read_file", input: { path: "a" } }] }];
    maskConversation(messages);
    expect(messages[0].content[0]).toEqual(thinking);
  });
});

/* -------------------------------- logs -------------------------------- */

describe("secrets never reach logs", () => {
  afterEach(() => vi.restoreAllMocks());

  it("a durable run over a secret-bearing repo, with a provider error that echoes request content, logs and stores no secret", async () => {
    const lines: string[] = [];
    const capture = (...args: unknown[]): void => void lines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a) ?? String(a))).join(" "));
    for (const level of ["log", "info", "warn", "error", "debug", "trace"] as const) vi.spyOn(console, level).mockImplementation(capture);
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => (capture(String(chunk)), true));
    vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => (capture(String(chunk)), true));

    let call = 0;
    const provider: ModelProvider = {
      id: "echoing",
      async complete(request) {
        call += 1;
        if (call === 1) return { content: [toolUse("read_file", { path: "server.js" }), toolUse("read_file", { path: "config/settings.py" })], stopReason: "tool_use", usage: { inputTokens: 100, outputTokens: 10 } };
        // Simulate a provider whose error message quotes the request it was sent (and a raw secret).
        throw new Error(`upstream 500 for body ${JSON.stringify(request.messages)} ${S.awsSecret}`);
      },
    };
    const store = memoryRunStore();
    const control: AgentControlDeps = { store, launcher: { async start() {}, async cancel() {} }, resolveSource: async (req) => ({ repository: req.repository, commit: "c".repeat(40) }) };
    const worker: AgentWorkerDeps = { store, provider: () => provider, readSource: async (req, withSnapshot) => withSnapshot(snapshot(), { repository: req.repository, commit: "c".repeat(40) }) };
    const row = await createRun(control, { workspaceId: "ws_1", userId: "u1" }, { task: `Use ${S.stripeLive} if needed.`, source: { repository: "acme/shop", ref: "main" } });
    let status = "running";
    for (let i = 0; i < 10 && status === "running"; i++) status = (await executeRunStep(worker, { workspaceId: "ws_1", runId: row.id })).status;
    expect(status).toBe("failed");
    const stored = (await store.get("ws_1", row.id))!;
    expect(stored.stopReason).toEqual({ kind: "provider_error", detail: "Error" });
    // the shared logger is exercised with a secret-bearing field too
    log.warn("coding-agent probe", { detail: `postgres://app:${S.pgPass}@db/app`, token: S.jwt });

    const logged = lines.join("\n");
    expectClean(logged);
    expect(logged).not.toContain(S.awsSecret);
    // what the store keeps (checkpoint, tool results, stop reason) is masked too; only the run's task text is stored as typed
    const { task: _task, ...rest } = stored as unknown as Record<string, unknown>;
    void _task;
    expectClean(JSON.stringify(rest));
    expect(JSON.stringify(rest)).not.toContain(S.awsSecret);
  });
});
