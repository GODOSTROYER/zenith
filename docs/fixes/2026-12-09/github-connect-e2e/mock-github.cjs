/* eslint-disable -- standalone local E2E harness (Playwright + fetch mock), not application code */
/*
 * E2E preload: answers api.github.com, github.com/login/oauth/access_token and
 * codeload.github.com with canned JSON so the Zenith GitHub App flow can run
 * without real credentials. Every other URL passes through unchanged.
 * Log: $MOCK_GITHUB_LOG (jsonl). Runtime toggles: $MOCK_GITHUB_STATE (json file).
 * Load with NODE_OPTIONS="--require <this file>".
 */
const fs = require("node:fs");
const LOG = process.env.MOCK_GITHUB_LOG || "/tmp/claude-0/s/218918631836/scratchpad/e2e/logs/mock.jsonl";
const STATE = process.env.MOCK_GITHUB_STATE || "/tmp/claude-0/s/218918631836/scratchpad/e2e/mock-state.json";
const TARBALL = process.env.MOCK_GITHUB_TARBALL || "/tmp/claude-0/s/218918631836/scratchpad/e2e/fixture.tar.gz";
const APP_ID = 12345, SLUG = "zenith-test", INST = 4242;
const SHA = "0123456789abcdef0123456789abcdef01234567";
const TREE_SHA = "1111111111111111111111111111111111111111";
const REPOS = {
  "e2e-org/private-app": { id: 900001, private: true, default_branch: "main" },
  "e2e-org/public-app": { id: 900002, private: false, default_branch: "main" },
  "vercel/next.js": { id: 70107786, private: false, default_branch: "canary" },
};
let mints = 0;
const state = () => { try { return JSON.parse(fs.readFileSync(STATE, "utf8")); } catch { return {}; } };
const kindOf = (auth) => !auth ? "none" : /^Bearer ghs_/.test(auth) ? "installation-token" : /^Bearer gho_/.test(auth) ? "user-token" : /^Bearer ey/.test(auth) ? "app-jwt" : /^Basic /.test(auth) ? "client-basic" : "other";
const log = (entry) => { try { fs.appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), pid: process.pid, ...entry }) + "\n"); } catch {} };
const json = (status, body, extra = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...extra } });

const original = globalThis.fetch;
async function mocked(input, init = {}) {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const host = url.hostname;
  if (!["api.github.com", "github.com", "codeload.github.com"].includes(host)) return original(input, init);
  const method = (init.method || (typeof input === "object" && input.method) || "GET").toUpperCase();
  const headers = new Headers(init.headers || (typeof input === "object" && input.headers) || {});
  const auth = headers.get("authorization");
  let body;
  if (init.body) { try { body = JSON.parse(String(init.body)); } catch { body = String(init.body).slice(0, 200); } }
  const st = state();
  const res = route(method, url, auth, body, st);
  const redacted = body && typeof body === "object" ? { ...body, ...(body.client_secret ? { client_secret: "<redacted>" } : {}), ...(body.code_verifier ? { code_verifier: `<${String(body.code_verifier).length} chars>` } : {}) } : body;
  log({ method, url: url.href, auth: kindOf(auth), body: redacted, status: res.status });
  return res;
}
function repoFrom(parts) { const key = `${parts[0]}/${parts[1]}`.toLowerCase(); return REPOS[key] ? { key, ...REPOS[key] } : undefined; }
function route(method, url, auth, body, st) {
  const kind = kindOf(auth);
  if (url.hostname === "github.com") {
    if (method === "POST" && url.pathname === "/login/oauth/access_token") {
      if (st.oauthFail) return json(200, { error: "bad_verification_code" });
      return json(200, { access_token: "gho_fake", token_type: "bearer", scope: "" });
    }
    return json(404, { message: "Not Found" });
  }
  if (url.hostname === "codeload.github.com") {
    const [owner, repo] = url.pathname.slice(1).split("/");
    const r = repoFrom([owner, repo]);
    if (!r || (r.private && kind !== "installation-token")) return json(404, { message: "Not Found" });
    return new Response(fs.readFileSync(TARBALL), { status: 200, headers: { "content-type": "application/x-gzip" } });
  }
  const p = url.pathname.split("/").filter(Boolean);
  if (method === "GET" && url.pathname === "/app") return kind === "app-jwt" ? json(200, { id: APP_ID, slug: SLUG, name: "Zenith Test" }) : json(401, { message: "Bad credentials" });
  if (method === "GET" && p[0] === "app" && p[1] === "installations" && p.length === 3) return kind === "app-jwt" ? json(200, { id: Number(p[2]), app_id: APP_ID, suspended_at: st.suspended ? new Date().toISOString() : null }) : json(401, {});
  if (method === "POST" && p[0] === "app" && p[1] === "installations" && p[3] === "access_tokens") {
    if (kind !== "app-jwt") return json(401, {});
    if (st.suspended) return json(403, { message: "This installation has been suspended" });
    const id = body && body.repository_ids && body.repository_ids[0];
    const entry = Object.entries(REPOS).find(([, v]) => v.id === id);
    if (!entry) return json(422, { message: "repository not in installation" });
    mints++;
    return json(201, { token: `ghs_fake${mints}`, expires_at: new Date(Date.now() + 3600_000).toISOString(), permissions: { contents: "read", metadata: "read" }, repository_selection: "selected", repositories: [{ id, full_name: entry[0] }] });
  }
  if (method === "DELETE" && url.pathname === "/installation/token") return kind === "installation-token" ? new Response(null, { status: 204 }) : json(401, {});
  if (method === "DELETE" && p[0] === "applications" && p[2] === "token") return /^Basic /.test(auth || "") ? new Response(null, { status: 204 }) : json(401, {});
  if (method === "GET" && p[0] === "user" && p[1] === "installations" && p.length === 2) {
    if (kind !== "user-token") return json(401, {});
    return json(200, { total_count: 1, installations: [{ id: INST, app_id: APP_ID, account: { login: "e2e-org" }, suspended_at: null }] });
  }
  if (method === "GET" && p[0] === "user" && p[1] === "installations" && p[3] === "repositories") {
    if (kind !== "user-token") return json(401, {});
    const repositories = Object.entries(REPOS).filter(([k]) => k.startsWith("e2e-org/")).map(([k, v]) => ({ id: v.id, full_name: k, name: k.split("/")[1], owner: { login: k.split("/")[0] }, private: v.private, default_branch: v.default_branch, permissions: { admin: true, pull: true } }));
    return json(200, { total_count: repositories.length, repositories });
  }
  if (p[0] === "repos" && p.length >= 3) {
    const r = repoFrom([p[1], p[2]]);
    if (!r) return json(404, { message: "Not Found" });
    const rest = p.slice(3);
    if (r.private && kind !== "installation-token" && kind !== "user-token" && !(kind === "app-jwt" && rest[0] === "installation")) return json(404, { message: "Not Found" });
    if (rest.length === 0) return json(200, { id: r.id, name: r.key.split("/")[1], full_name: r.key, owner: { login: r.key.split("/")[0] }, private: r.private, default_branch: r.default_branch, permissions: { admin: true, push: true, pull: true } });
    if (rest[0] === "installation") return kind === "app-jwt" && r.key.startsWith("e2e-org/") ? json(200, { id: INST, app_id: APP_ID, suspended_at: st.suspended ? new Date().toISOString() : null }) : json(404, { message: "Not Found" });
    if (rest[0] === "commits") return new Response(SHA, { status: 200, headers: { "content-type": "application/vnd.github.sha" } });
    if (rest[0] === "branches") return json(200, [{ name: "main", commit: { sha: SHA }, protected: true }, { name: "develop", commit: { sha: SHA.replace(/0/g, "a") }, protected: false }]);
    if (rest[0] === "git" && rest[1] === "trees") return json(200, { sha: rest[2], truncated: false, tree: [
      { path: "Dockerfile", mode: "100644", type: "blob", sha: "2222222222222222222222222222222222222222" },
      { path: "package.json", mode: "100644", type: "blob", sha: "3333333333333333333333333333333333333333" },
      { path: "server.js", mode: "100644", type: "blob", sha: "4444444444444444444444444444444444444444" },
    ] });
  }
  return json(404, { message: "Not Found (mock)" });
}
globalThis.fetch = mocked;
log({ event: "mock-loaded", argv: process.argv.slice(1, 3).join(" ") });
