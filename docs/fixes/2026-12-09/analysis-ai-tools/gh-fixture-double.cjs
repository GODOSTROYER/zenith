/* eslint-disable @typescript-eslint/no-require-imports -- standalone local E2E/evidence harness (CommonJS), not application code */
// TEST DOUBLE (screenshots only; never load in production). Preload with
//   NODE_OPTIONS="--require ./docs/fixes/2026-12-09/analysis-ai-tools/gh-fixture-double.cjs"
//   GH_FIXTURES='{"owner/repo":"/abs/path/to/fixture/dir", ...}'
// Each fixture directory is copied into a throwaway git repository at startup. The double answers the
// GitHub calls Zenith's inspector makes (repo info, commit SHA, git trees, codeload tarball) from those
// repositories. Every other request to a GitHub host is refused (403), so no real GitHub is contacted.
// Unknown repositories answer 404, exactly as GitHub does for a nonexistent public repository.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const MAP = JSON.parse(process.env.GH_FIXTURES || "{}");
const repos = {};
for (const [name, src] of Object.entries(MAP)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gh-fixture-"));
  fs.cpSync(src, dir, { recursive: true });
  // Golden fixtures store source files as `name.ext.src` so tsc/eslint skip them; restore real names.
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name.endsWith(".src")) fs.renameSync(f, f.slice(0, -4)); } };
  walk(dir);
  const git = (...a) => execFileSync("git", ["-C", dir, ...a], { env: { ...process.env, GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid", GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid", GIT_AUTHOR_DATE: "2026-12-09T00:00:00Z", GIT_COMMITTER_DATE: "2026-12-09T00:00:00Z" } }).toString();
  git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "fixture");
  repos[name.toLowerCase()] = { dir, git };
}
const real = globalThis.fetch;
const GH = /^(?:[a-z0-9-]+\.)?(?:github\.com|githubusercontent\.com)$/;
globalThis.fetch = async function (input, init) {
  const url = new URL(typeof input === "string" ? input : input.url);
  if (!GH.test(url.hostname)) return real(input, init);
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  if (url.hostname === "api.github.com") {
    const m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(url.pathname);
    const r = m && repos[`${m[1]}/${m[2]}`.toLowerCase()];
    if (!r) return json({ message: "Not Found" }, 404);
    const rest = m[3] || "";
    if (rest === "") return json({ id: 1000 + Object.keys(repos).indexOf(`${m[1]}/${m[2]}`.toLowerCase()), private: false, name: m[2], owner: { login: m[1] } });
    if (rest.startsWith("/commits/")) return new Response(r.git("rev-parse", "HEAD").trim(), { status: 200 });
    const t = /^\/git\/trees\/([a-f0-9]{40})$/.exec(rest);
    if (t) return json({ sha: t[1], truncated: false, tree: r.git("ls-tree", t[1]).trim().split("\n").filter(Boolean).map((l) => { const [meta, p] = l.split("\t"); const [mode, type, sha] = meta.split(" "); return { path: p, mode, type, sha }; }) });
    return json({ message: "Not Found" }, 404);
  }
  if (url.hostname === "codeload.github.com") {
    const m = /^\/([^/]+)\/([^/]+)\/tar\.gz\/(.+)$/.exec(url.pathname);
    const r = m && repos[`${m[1]}/${m[2]}`.toLowerCase()];
    if (!r) return new Response("Not Found", { status: 404 });
    const sha = r.git("rev-parse", "HEAD").trim();
    const tgz = execFileSync("git", ["-C", r.dir, "archive", "--format=tar.gz", `--prefix=${m[2]}-${sha}/`, sha]);
    return new Response(tgz, { status: 200, headers: { "content-type": "application/x-gzip", "content-length": String(tgz.length) } });
  }
  return new Response("blocked by test double", { status: 403 });
};
