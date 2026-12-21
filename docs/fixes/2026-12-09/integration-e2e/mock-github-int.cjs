/* eslint-disable -- standalone local E2E harness (fetch mock preload), not application code */
/*
 * Integration E2E preload: mock-github.cjs (GitHub App: JWT, installation tokens, OAuth, user installations,
 * repos, branches) combined with gh-fixture-double.cjs behaviour (commits, git trees and the codeload tarball
 * are served from a real git repository built from a golden analysis fixture, so the Source page can analyse it).
 * Every request to a GitHub host is answered locally; nothing reaches github.com. Other hosts pass through.
 * Env: MOCK_GITHUB_LOG (jsonl), MOCK_GITHUB_FIXTURE (fixture dir; default tests/analysis/golden/fixtures/node-docker).
 * Load with NODE_OPTIONS="--require <this file>".
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const LOG = process.env.MOCK_GITHUB_LOG || path.join(os.tmpdir(), "mock-github-int.jsonl");
const FIXTURE = process.env.MOCK_GITHUB_FIXTURE || "/home/user/zenith/tests/analysis/golden/fixtures/node-docker";
const APP_ID = 12345, SLUG = "zenith-test", INST = 4242;
const REPOS = {
  "e2e-org/private-app": { id: 900001, private: true, default_branch: "main" },
  "e2e-org/public-app": { id: 900002, private: false, default_branch: "main" },
};

// One throwaway git repository holding the fixture (".src" suffixes restored), shared by both repos.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gh-int-fixture-"));
fs.cpSync(FIXTURE, dir, { recursive: true });
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name.endsWith(".src")) fs.renameSync(f, f.slice(0, -4)); } };
walk(dir);
const genv = { ...process.env, GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid", GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid", GIT_AUTHOR_DATE: "2026-12-09T00:00:00Z", GIT_COMMITTER_DATE: "2026-12-09T00:00:00Z", NODE_OPTIONS: "" };
const git = (...a) => execFileSync("git", ["-C", dir, ...a], { env: genv }).toString();
git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "fixture");
const SHA = git("rev-parse", "HEAD").trim();

let mints = 0;
const kindOf = (auth) => !auth ? "none" : /^Bearer ghs_/.test(auth) ? "installation-token" : /^Bearer gho_/.test(auth) ? "user-token" : /^Bearer ey/.test(auth) ? "app-jwt" : /^Basic /.test(auth) ? "client-basic" : "other";
const log = (entry) => { try { fs.appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), pid: process.pid, ...entry }) + "\n"); } catch {} };
const json = (status, body) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const original = globalThis.fetch;
globalThis.fetch = async function mocked(input, init = {}) {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (!/^(?:[a-z0-9-]+\.)?(?:github\.com|githubusercontent\.com)$/.test(url.hostname)) return original(input, init);
  const method = (init.method || (typeof input === "object" && input.method) || "GET").toUpperCase();
  const headers = new Headers(init.headers || (typeof input === "object" && input.headers) || {});
  const auth = headers.get("authorization");
  let body;
  if (init.body && typeof init.body === "string") { try { body = JSON.parse(init.body); } catch { body = init.body.slice(0, 200); } }
  const res = route(method, url, auth, body);
  const redacted = body && typeof body === "object" ? { ...body, ...(body.client_secret ? { client_secret: "<redacted>" } : {}), ...(body.code_verifier ? { code_verifier: "<redacted>" } : {}) } : body;
  log({ method, url: url.href, auth: kindOf(auth), body: redacted, status: res.status });
  return res;
};
function repoFrom(owner, name) { const key = `${owner}/${name}`.toLowerCase(); return REPOS[key] ? { key, ...REPOS[key] } : undefined; }
function route(method, url, auth, body) {
  const kind = kindOf(auth);
  if (url.hostname === "github.com") {
    if (method === "POST" && url.pathname === "/login/oauth/access_token") return json(200, { access_token: "gho_fake", token_type: "bearer", scope: "" });
    return json(404, { message: "Not Found" });
  }
  if (url.hostname === "codeload.github.com") {
    const m = /^\/([^/]+)\/([^/]+)\/(?:tar\.gz|legacy\.tar\.gz)\/(.+)$/.exec(url.pathname);
    const r = m && repoFrom(m[1], m[2]);
    if (!r || (r.private && kind !== "installation-token")) return json(404, { message: "Not Found" });
    const tgz = execFileSync("git", ["-C", dir, "archive", "--format=tar.gz", `--prefix=${m[2]}-${SHA}/`, SHA], { env: genv });
    return new Response(tgz, { status: 200, headers: { "content-type": "application/x-gzip", "content-length": String(tgz.length) } });
  }
  if (url.hostname !== "api.github.com") return json(403, { message: "blocked by integration mock" });
  const p = url.pathname.split("/").filter(Boolean);
  if (method === "GET" && url.pathname === "/app") return kind === "app-jwt" ? json(200, { id: APP_ID, slug: SLUG, name: "Zenith Test" }) : json(401, { message: "Bad credentials" });
  if (method === "GET" && p[0] === "app" && p[1] === "installations" && p.length === 3) return kind === "app-jwt" ? json(200, { id: Number(p[2]), app_id: APP_ID, suspended_at: null }) : json(401, {});
  if (method === "POST" && p[0] === "app" && p[1] === "installations" && p[3] === "access_tokens") {
    if (kind !== "app-jwt") return json(401, {});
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
    const repositories = Object.entries(REPOS).map(([k, v]) => ({ id: v.id, full_name: k, name: k.split("/")[1], owner: { login: k.split("/")[0] }, private: v.private, default_branch: v.default_branch, permissions: { admin: true, pull: true } }));
    return json(200, { total_count: repositories.length, repositories });
  }
  if (p[0] === "repos" && p.length >= 3) {
    const r = repoFrom(p[1], p[2]);
    if (!r) return json(404, { message: "Not Found" });
    const rest = p.slice(3);
    if (r.private && kind !== "installation-token" && kind !== "user-token" && !(kind === "app-jwt" && rest[0] === "installation")) return json(404, { message: "Not Found" });
    if (rest.length === 0) return json(200, { id: r.id, name: r.key.split("/")[1], full_name: r.key, owner: { login: r.key.split("/")[0] }, private: r.private, default_branch: r.default_branch, permissions: { admin: true, push: true, pull: true } });
    if (rest[0] === "installation") return kind === "app-jwt" ? json(200, { id: INST, app_id: APP_ID, suspended_at: null }) : json(404, { message: "Not Found" });
    if (rest[0] === "commits") return new Response(SHA, { status: 200, headers: { "content-type": "application/vnd.github.sha" } });
    if (rest[0] === "branches") return json(200, [{ name: "main", commit: { sha: SHA }, protected: true }, { name: "develop", commit: { sha: SHA }, protected: false }]);
    if (rest[0] === "git" && rest[1] === "trees" && /^[a-f0-9]{40}$/.test(rest[2] || "")) {
      const tree = git("ls-tree", rest[2]).trim().split("\n").filter(Boolean).map((l) => { const [meta, fp] = l.split("\t"); const [mode, type, sha] = meta.split(" "); return { path: fp, mode, type, sha }; });
      return json(200, { sha: rest[2], truncated: false, tree });
    }
  }
  return json(404, { message: "Not Found (mock)" });
}
log({ event: "mock-loaded", sha: SHA, fixture: FIXTURE, argv: process.argv.slice(1, 3).join(" ") });
