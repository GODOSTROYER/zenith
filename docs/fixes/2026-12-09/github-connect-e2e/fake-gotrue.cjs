/* eslint-disable -- standalone local E2E harness (Playwright + fetch mock), not application code */
/*
 * Minimal fake Supabase Auth (GoTrue) for local E2E only. NOT a real identity provider.
 * Issues HS256 access tokens signed with a throwaway local secret; GET /auth/v1/user
 * verifies them and returns a confirmed user with a verified TOTP factor (AAL2 session).
 * usage: node fake-gotrue.cjs [port]   (default 54399)
 * Also: node fake-gotrue.cjs --mint <userKey> -> prints cookie value for sb-localhost-auth-token
 */
const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const SECRET = "local-e2e-only-hs256-secret";
const LOG = "/tmp/claude-0/s/218918631836/scratchpad/e2e/logs/fake-gotrue.jsonl";
const USERS = {
  admin: { id: "8f1d3a52-6f6e-4a0e-9a51-0e2e00000001", email: "e2e-admin@example.test", name: "E2E Admin" },
  other: { id: "8f1d3a52-6f6e-4a0e-9a51-0e2e00000002", email: "e2e-other@example.test", name: "E2E Other" },
};
const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
function sign(payload) {
  const data = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}`;
  return `${data}.${crypto.createHmac("sha256", SECRET).update(data).digest("base64url")}`;
}
function verify(token) {
  const [h, p, s] = String(token).split(".");
  if (!s) return null;
  const expected = crypto.createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url");
  if (expected.length !== s.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(s))) return null;
  const payload = JSON.parse(Buffer.from(p, "base64url").toString());
  return payload.exp > Date.now() / 1000 ? payload : null;
}
function userJson(u) {
  const now = new Date().toISOString();
  return { id: u.id, aud: "authenticated", role: "authenticated", email: u.email, email_confirmed_at: now, confirmed_at: now, last_sign_in_at: now,
    app_metadata: { provider: "email", providers: ["email"] }, user_metadata: { full_name: u.name },
    factors: [{ id: "f-" + u.id.slice(-4), friendly_name: "e2e totp", factor_type: "totp", status: "verified", created_at: now, updated_at: now }],
    identities: [], created_at: now, updated_at: now, is_anonymous: false };
}
function session(key) {
  const u = USERS[key]; const now = Math.floor(Date.now() / 1000);
  const sessionId = crypto.randomUUID();
  const access_token = sign({ aud: "authenticated", exp: now + 3600, iat: now, iss: "http://localhost:54399/auth/v1", sub: u.id, email: u.email, phone: "",
    app_metadata: { provider: "email", providers: ["email"] }, user_metadata: { full_name: u.name }, role: "authenticated", aal: "aal2",
    amr: [{ method: "password", timestamp: now - 30 }, { method: "totp", timestamp: now - 10 }], session_id: sessionId, is_anonymous: false });
  return { access_token, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: `rt-${key}-${sessionId}`, user: userJson(u) };
}
if (process.argv[2] === "--mint") {
  process.stdout.write("base64-" + Buffer.from(JSON.stringify(session(process.argv[3] || "admin"))).toString("base64url"));
  process.exit(0);
}
const port = Number(process.argv[2] || 54399);
http.createServer((req, res) => {
  const cors = { "access-control-allow-origin": req.headers.origin || "*", "access-control-allow-credentials": "true", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS" };
  const send = (status, body) => { res.writeHead(status, { "content-type": "application/json", ...cors }); res.end(body === undefined ? "" : JSON.stringify(body)); };
  let raw = ""; req.on("data", (c) => (raw += c)); req.on("end", () => {
    const url = new URL(req.url, `http://localhost:${port}`);
    const bearer = (req.headers.authorization || "").replace(/^Bearer /, "");
    let status = 404, body = { message: "not found (fake gotrue)" };
    if (req.method === "OPTIONS") { status = 204; body = undefined; }
    else if (url.pathname === "/auth/v1/user" && req.method === "GET") {
      const claims = verify(bearer); const u = claims && Object.values(USERS).find((x) => x.id === claims.sub);
      if (u) { status = 200; body = userJson(u); } else { status = 401; body = { code: 401, error_code: "bad_jwt", msg: "invalid JWT" }; }
    } else if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token") {
      let rt = ""; try { rt = JSON.parse(raw).refresh_token; } catch {}
      const key = /^rt-(\w+)-/.exec(rt || "")?.[1];
      if (key && USERS[key]) { status = 200; body = session(key); } else { status = 400; body = { error: "invalid_grant" }; }
    } else if (url.pathname === "/auth/v1/logout") { status = 204; body = undefined; }
    else if (url.pathname === "/auth/v1/.well-known/jwks.json") { status = 200; body = { keys: [] }; }
    try { fs.appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), m: req.method, p: url.pathname + url.search, status }) + "\n"); } catch {}
    send(status, body);
  });
}).listen(port, () => console.log(`fake gotrue on ${port}`));
