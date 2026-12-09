// TEST DOUBLE for the audit only: this sandbox's proxy refuses api.github.com for repos not attached to the
// session (codeload.github.com is allowed). Answers repo-info / commit / tree metadata from local shallow clones.
const { execFileSync } = require("node:child_process");
const MAP = JSON.parse(process.env.GH_DOUBLE_MAP || "{}"); // "owner/repo" -> local dir
const real = globalThis.fetch;
const git = (dir, args) => execFileSync("git", ["-C", dir, ...args]).toString();
globalThis.fetch = async function (input, init) {
  const url = typeof input === "string" ? input : input.url;
  const m = /^https:\/\/api\.github\.com\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(url);
  if (!m) return real(input, init);
  const dir = MAP[`${m[1]}/${m[2]}`.toLowerCase()];
  if (!dir) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
  const rest = m[3] || "";
  const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
  if (rest === "") return json({ id: Math.abs([...dir].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7)), private: false, name: m[2], owner: { login: m[1] } });
  if (rest.startsWith("/commits/")) return new Response(git(dir, ["rev-parse", "HEAD"]).trim(), { status: 200 });
  const t = /^\/git\/trees\/([a-f0-9]{40})$/.exec(rest);
  if (t) {
    const tree = git(dir, ["ls-tree", t[1]]).trim().split("\n").filter(Boolean).map((l) => { const [meta, path] = l.split("\t"); const [mode, type, sha] = meta.split(" "); return { path, mode, type, sha }; });
    return json({ sha: t[1], tree, truncated: false });
  }
  return new Response("{}", { status: 404 });
};
