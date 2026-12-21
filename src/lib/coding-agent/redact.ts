/**
 * Secret redaction for everything the coding agent sends to a model (PROD-MACH-06).
 *
 * Repository files are untrusted DATA and may contain hard-coded credentials.
 * `.env*` values are already removed at intake; this is the second line for every
 * other file (source, compose, terraform, CI, JSON service-account files...). It
 * runs on every tool result before it is fenced (`tools.ts` `runTool`), on the
 * initial prompt, and over the whole conversation before each model call
 * (`runner.ts`), so a new tool or a stored legacy checkpoint cannot bypass it.
 *
 * What it masks (each match becomes `[REDACTED:<kind>]`; nothing else changes and
 * newlines are kept, so line numbers the model cites stay true):
 *  - PEM private-key blocks (RSA, EC, DSA, OPENSSH, ENCRYPTED, PGP), including the
 *    `\n`-escaped form inside GCP service-account JSON
 *  - vendor tokens with a recognisable shape: AWS access key ids, Google API keys,
 *    GitHub, Stripe, Slack (tokens and webhook URLs), Anthropic / OpenAI, npm,
 *    Twilio, SendGrid, JWTs, `Bearer` / `Basic` / `Token` credentials
 *  - the password of any `scheme://user:password@host` URL (scheme, user and host kept)
 *  - the value of any assignment whose NAME looks secret (`password`, `secret`,
 *    `token`, `api_key`, `access_key`, `private_key`, `client_secret`, `auth`,
 *    `credential`, ...) in `KEY=val`, `key: val`, `"key": "val"`, `key = 'val'`
 *    forms, when the value is not an obvious placeholder (`changeme`, `<...>`,
 *    `${VAR}`, `process.env.X`, `os.environ[...]`, empty) and is long and varied
 *    enough to be a credential (length >= 8, Shannon entropy >= 2.5 bits/char).
 *
 * It is a heuristic: a secret with no recognisable shape under an innocuous name
 * passes. It never returns or records a matched VALUE, only counts and kinds.
 *
 * Every pattern is linear-time on hostile input: each starts with a literal or a
 * lookbehind-anchored token start, and every unbounded run is followed only by
 * an optional part or by a literal the run's own class excludes, so a failed
 * attempt never rescans a run. Structural checks happen in code after the match.
 * `tests/coding-agent/redact.test.ts` holds a 1 MB adversarial timing test.
 */

export interface RedactionResult {
  text: string;
  /** Number of values replaced. */
  count: number;
  /** Distinct kinds replaced, sorted. Never the values. */
  kinds: string[];
}

/** A running tally for one agent run (count + kinds; never values). */
export interface RedactionTally {
  count: number;
  kinds: Set<string>;
}

export const marker = (kind: string): string => `[REDACTED:${kind}]`;

/* ------------------------------- helpers ------------------------------- */

/** Shannon entropy in bits per character. */
export function shannonEntropy(value: string): number {
  if (value.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const c of counts.values()) {
    const p = c / value.length;
    h -= p * Math.log2(p);
  }
  return h;
}

const PLACEHOLDER_WORDS = new Set([
  "changeme", "change-me", "change_me", "changeit", "password", "passwd", "secret", "token", "example", "sample", "dummy", "test", "testing",
  "placeholder", "redacted", "null", "none", "nil", "undefined", "true", "false", "required", "optional", "todo", "tbd", "fixme", "xxx", "string",
]);

/** Obvious placeholders and references that are not themselves secrets. */
export function isPlaceholder(raw: string): boolean {
  const v = raw.trim();
  if (v.length === 0) return true;
  const lower = v.toLowerCase();
  if (PLACEHOLDER_WORDS.has(lower)) return true;
  if (lower.startsWith("[redacted")) return true;
  if (/^<[^>]*>?$/.test(v)) return true; // <your-key>
  if (v.startsWith("${") || v.startsWith("$(") || v.startsWith("{{") || v.startsWith("%(") || v.startsWith("#{") || v.startsWith("%{")) return true;
  if (/^\$[A-Za-z_][A-Za-z0-9_]*$/.test(v)) return true; // $VAR
  if (/^(?:process\.env|import\.meta\.env|os\.environ|os\.getenv|env\(|ENV\[|ENV\.fetch|System\.getenv|Deno\.env|getenv\(|secrets\.|vars\.|config\.|settings\.)/.test(v)) return true;
  if (/^(?:your|my|insert|put|enter|replace|add)[-_ ]/i.test(v)) return true; // your-api-key, replace_me
  if (/^(?:x+|\*+|\.+|-+|0+|#+)$/i.test(v)) return true; // xxxxxxxx, ********
  if (/^(?:https?|wss?|file):\/\/[^@\s]*$/i.test(v)) return true; // a URL without userinfo is a location, not a credential
  if (/^vault:|^arn:|^projects\/[^/]+\/secrets\//.test(v)) return true; // references to secret stores
  return false;
}

/* --------------------------- named assignments --------------------------- */

const SECRET_SEGMENTS = new Set(["password", "passwd", "pwd", "pass", "passphrase", "secret", "secrets", "token", "auth", "authorization", "credential", "credentials", "apikey", "privatekey", "accesskey", "sessionkey", "signingkey", "masterkey", "encryptionkey"]);
const SECRET_JOINED = ["apikey", "accesskey", "privatekey", "clientsecret", "secretkey", "signingkey", "encryptionkey", "masterkey", "authtoken", "accesstoken", "refreshtoken", "bearertoken", "webhooksecret", "connectionstring", "dsn"];

/** Kind for a secret-looking name, or undefined when the name does not look secret. */
export function secretNameKind(name: string): string | undefined {
  if (name.length === 0 || name.length > 120) return undefined;
  const segments = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const joined = segments.join("");
  if (joined.includes("secretaccesskey") || joined.includes("awssecret")) return "aws_secret_access_key";
  if (joined.includes("privatekeyid")) return "private_key_id";
  if (segments.some((s) => SECRET_SEGMENTS.has(s)) || SECRET_JOINED.some((j) => joined.includes(j))) {
    if (segments.some((s) => s === "password" || s === "passwd" || s === "pwd" || s === "pass" || s === "passphrase")) return "password";
    return "secret_assignment";
  }
  return undefined;
}

const ENTROPY_MIN = 2.5;
const VALUE_MIN = 8;
/** `a.b.c`, `foo(`, `bar[` without quotes: a code reference, not a literal. */
const CODE_REFERENCE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+[([]?$|^[A-Za-z_$][\w$]*[([]$/;

function assignmentValueIsSecret(value: string, quoted: boolean): boolean {
  if (value.length < VALUE_MIN) return false;
  if (value.includes("[REDACTED:")) return false;
  if (isPlaceholder(value)) return false;
  if (!quoted && CODE_REFERENCE.test(value)) return false;
  return shannonEntropy(value) >= ENTROPY_MIN;
}

/* -------------------------------- rules -------------------------------- */

interface Rule {
  kind: string;
  pattern: RegExp;
  /** Return the replacement, or undefined to keep the match as is. */
  replace: (match: string, groups: (string | undefined)[]) => string | undefined;
}

const hasDigit = (s: string): boolean => /[0-9]/.test(s);
const hasLetter = (s: string): boolean => /[A-Za-z]/.test(s);

const RULES: readonly Rule[] = [
  // scheme://user:password@host -> keep scheme, user and host; replace only the password.
  {
    kind: "connection_password",
    pattern: /(?<![A-Za-z0-9+.-])([A-Za-z][A-Za-z0-9+.-]{0,30}:\/\/)([^\s:@/"'<>`]*):([^\s@/"'<>`]+)@/g,
    replace: (_m, [scheme, user, password]) => (isPlaceholder(password ?? "") || /^[$%{]/.test(password ?? "") ? undefined : `${scheme}${user}:${marker("connection_password")}@`),
  },
  {
    kind: "slack_webhook",
    pattern: /https:\/\/hooks\.slack\.com\/(services|workflows|triggers)\/[A-Za-z0-9/_-]+/g,
    replace: (m, [area]) => (m.length > 40 ? `https://hooks.slack.com/${area}/${marker("slack_webhook")}` : undefined),
  },
  {
    kind: "jwt",
    pattern: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]*){0,2}/g,
    replace: (m) => {
      const parts = m.split(".");
      return parts.length === 3 && parts[0].length >= 10 && parts[1].startsWith("eyJ") && parts[1].length >= 10 ? marker("jwt") : undefined;
    },
  },
  {
    kind: "aws_access_key_id",
    pattern: /(?<![A-Za-z0-9])(?:AKIA|ASIA|AIDA|AROA|AGPA|ANPA|ABIA|ACCA|A3T[A-Z0-9])[A-Z0-9]{16}(?![A-Za-z0-9])/g,
    replace: () => marker("aws_access_key_id"),
  },
  {
    kind: "google_api_key",
    pattern: /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])/g,
    replace: () => marker("google_api_key"),
  },
  {
    kind: "github_token",
    pattern: /(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+)/g,
    replace: (m) => (m.length >= 40 ? marker("github_token") : undefined),
  },
  {
    kind: "stripe_key",
    pattern: /(?<![A-Za-z0-9_])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]+|(?<![A-Za-z0-9_])whsec_[A-Za-z0-9]+/g,
    replace: (m) => (m.length >= 20 ? marker("stripe_key") : undefined),
  },
  {
    kind: "slack_token",
    pattern: /(?<![A-Za-z0-9_-])xox[abprse]-[A-Za-z0-9-]+/g,
    replace: (m) => (m.length >= 15 && hasDigit(m) ? marker("slack_token") : undefined),
  },
  {
    kind: "anthropic_or_openai_key",
    pattern: /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]+/g,
    replace: (m) => {
      const body = m.slice(3);
      if (body.startsWith("ant-")) return body.length >= 24 ? marker("anthropic_api_key") : undefined;
      return body.length >= 20 && hasDigit(body) && hasLetter(body) ? marker("openai_api_key") : undefined;
    },
  },
  {
    kind: "npm_token",
    pattern: /(?<![A-Za-z0-9_])npm_[A-Za-z0-9]+/g,
    replace: (m) => (m.length === 40 ? marker("npm_token") : undefined),
  },
  {
    kind: "twilio",
    pattern: /(?<![A-Za-z0-9])(?:SK|AC)[0-9a-fA-F]{32}(?![A-Za-z0-9])/g,
    replace: () => marker("twilio"),
  },
  {
    kind: "sendgrid_api_key",
    pattern: /(?<![A-Za-z0-9_])SG\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
    replace: (m) => (m.length >= 50 ? marker("sendgrid_api_key") : undefined),
  },
  {
    kind: "http_credential",
    pattern: /(?<![A-Za-z0-9_])(Bearer|Basic|Token)([ \t]+)([A-Za-z0-9._~+/=-]+)/gi,
    replace: (_m, [scheme, gap, token]) => {
      const t = token ?? "";
      if (t.length < 8 || isPlaceholder(t) || t.startsWith("[")) return undefined;
      return hasDigit(t) || t.length >= 24 ? `${scheme}${gap}${marker("http_credential")}` : undefined;
    },
  },
  // NAME <sep> VALUE where NAME looks secret. Runs last so specific kinds win.
  {
    kind: "secret_assignment",
    pattern: /(?<![A-Za-z0-9_.$-])(-{0,2}[A-Za-z_][A-Za-z0-9_.-]*)(["']?)([ \t]*(?::=|=>|[:=])[ \t]*)(?:(["'`])([^"'`\r\n]+)|([^\s"'`,;)}\]]+))/g,
    replace: (_m, [name, nameQuote, sep, valueQuote, quotedValue, bareValue]) => {
      const kind = secretNameKind(name ?? "");
      if (!kind) return undefined;
      const quoted = valueQuote !== undefined;
      const value = (quoted ? quotedValue : bareValue) ?? "";
      if (sep?.trim() === "=" && value.startsWith("=")) return undefined; // `a == b`
      if (!assignmentValueIsSecret(value, quoted)) return undefined;
      return `${name}${nameQuote ?? ""}${sep}${quoted ? valueQuote : ""}${marker(kind)}`;
    },
  },
];

/* ---------------------------- PEM private keys ---------------------------- */

const PEM_HEADER = /-----BEGIN (?:[A-Z0-9]{1,12} ){0,3}PRIVATE KEY(?: BLOCK)?-----/y;
const PEM_END = "-----END ";

/** Remove private-key blocks without regex backtracking; newlines inside a block are kept so line numbers stay true. */
function redactPem(text: string, tally: RedactionTally): string {
  let out = "";
  let from = 0;
  let searchAt = 0;
  for (;;) {
    const begin = text.indexOf("-----BEGIN ", searchAt);
    if (begin < 0) break;
    PEM_HEADER.lastIndex = begin;
    const header = PEM_HEADER.exec(text);
    if (!header) {
      searchAt = begin + 11;
      continue;
    }
    const endStart = text.indexOf(PEM_END, begin + header[0].length);
    let stop: number;
    if (endStart < 0) {
      stop = text.length; // unterminated: everything after the header is key material
    } else {
      const close = text.indexOf("-----", endStart + PEM_END.length);
      stop = close < 0 ? text.length : Math.min(text.length, close + 5);
    }
    const block = text.slice(begin, stop);
    let newlines = 0;
    for (let i = 0; i < block.length; i++) if (block.charCodeAt(i) === 10) newlines++;
    out += text.slice(from, begin) + marker("private_key") + "\n".repeat(newlines);
    tally.count += 1;
    tally.kinds.add("private_key");
    from = stop;
    searchAt = stop;
    if (endStart < 0) break;
  }
  return from === 0 ? text : out + text.slice(from);
}

/* --------------------------------- API --------------------------------- */

/** Mask secrets in `text`. Idempotent: redacting the output again changes nothing. */
export function redactSecrets(text: string): RedactionResult {
  const tally: RedactionTally = { count: 0, kinds: new Set<string>() };
  let out = redactPem(text, tally);
  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    out = out.replace(rule.pattern, (match: string, ...rest: unknown[]) => {
      // replace() passes (match, ...groups, offset, input); none of these patterns has named groups.
      const groups = rest.slice(0, -2) as (string | undefined)[];
      const replacement = rule.replace(match, groups);
      if (replacement === undefined || replacement === match) return match;
      tally.count += 1;
      const kind = /\[REDACTED:([a-z_]+)\]/.exec(replacement)?.[1] ?? rule.kind;
      tally.kinds.add(kind);
      return replacement;
    });
  }
  return { text: out, count: tally.count, kinds: [...tally.kinds].sort() };
}

/** Redact `text` and add what was found to a run's tally. */
export function redactInto(tally: RedactionTally | undefined, text: string): string {
  const r = redactSecrets(text);
  if (tally && r.count > 0) {
    tally.count += r.count;
    for (const k of r.kinds) tally.kinds.add(k);
  }
  return r.text;
}
