/**
 * Loaded into the development server with `--import`: answers every GitHub request from fixtures and refuses any other
 * outbound host, so the browser journey never leaves this machine. The scenario file lets the journey revoke access.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { FIXTURE_COMMIT, MONOREPO_FILES, NO_DOCKERFILE_FILES, tarball, treesFor } from "../../sources/github-fixture-data";

const REPOS = [
  { id: 101, name: "shop", files: MONOREPO_FILES }, { id: 102, name: "plain", files: NO_DOCKERFILE_FILES },
  { id: 103, name: "legacy", files: MONOREPO_FILES, archived: true }, { id: 104, name: "blank", files: {} as Record<string, string> },
].map(r => ({ ...r, trees: treesFor(FIXTURE_COMMIT, r.files), archive: tarball(r.files) }));
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const listed = (r: (typeof REPOS)[number]) => ({ id: r.id, name: r.name, full_name: `acme/${r.name}`, private: true, archived: r.archived ?? false, owner: { login: "acme" }, default_branch: "main", permissions: { admin: true } });
const removed = (): number[] => { try { return JSON.parse(readFileSync(process.env.MOCK_GITHUB_SCENARIO!, "utf8")).removed ?? []; } catch { return []; } };
const live = () => REPOS.filter(r => !removed().includes(r.id));

function github(url: URL, init?: RequestInit): Response | undefined {
  const path = url.pathname, api = url.origin === "https://api.github.com";
  if (url.href === "https://github.com/login/oauth/access_token") return json({ access_token: "synthetic-user-token", token_type: "bearer" });
  if (url.origin === "https://codeload.github.com") {
    const repo = live().find(r => path === `/acme/${r.name}/tar.gz/${FIXTURE_COMMIT}`);
    return repo ? new Response(new Uint8Array(repo.archive)) : json({ message: "Not Found" }, 404);
  }
  if (!api) return undefined;
  if (init?.method === "DELETE") return new Response(null, { status: 204 });
  if (path === "/app") return json({ id: 42, slug: "zenith-test" });
  if (path === "/app/installations/7") return json({ id: 7, app_id: 42, suspended_at: null });
  if (path === "/app/installations/7/access_tokens") {
    const asked = (JSON.parse(String(init?.body ?? "{}")).repository_ids ?? []) as number[];
    if (asked.some(id => !live().some(r => r.id === id))) return json({ message: "Unprocessable" }, 422);
    return json({ token: "synthetic-installation-token", expires_at: new Date(Date.now() + 3_600_000).toISOString(), permissions: { contents: "read", metadata: "read" }, repositories: live().filter(r => asked.includes(r.id)).map(r => ({ id: r.id, full_name: `acme/${r.name}` })) }, 201);
  }
  if (path === "/user/installations") return json({ total_count: 1, installations: [{ id: 7, app_id: 42 }] });
  if (path === "/user/installations/7/repositories" || path === "/installation/repositories") return json({ total_count: live().length, repositories: live().map(listed) });
  const repo = live().find(r => path === `/repos/acme/${r.name}` || path.startsWith(`/repos/acme/${r.name}/`));
  if (!repo) return json({ message: "Not Found" }, 404);
  const rest = path.slice(`/repos/acme/${repo.name}`.length), empty = !Object.keys(repo.files).length;
  if (rest === "") return json(listed(repo));
  if (rest === "/installation") return json({ id: 7, app_id: 42, suspended_at: null });
  if (rest === "/branches") return json(empty ? [] : ["main", "release"].map(name => ({ name, protected: name === "main", commit: { sha: FIXTURE_COMMIT } })));
  if (rest.startsWith("/commits/")) return empty ? json({ message: "Git Repository is empty." }, 409) : new Response(FIXTURE_COMMIT);
  if (rest.startsWith("/git/trees/")) return json(repo.trees[rest.slice("/git/trees/".length)] ?? { truncated: false, tree: [] });
  return json({ message: "Not Found" }, 404);
}

// The journey waits for this file: without it the server could reach the real GitHub, so nothing may be clicked.
if (process.env.MOCK_GITHUB_READY) writeFileSync(process.env.MOCK_GITHUB_READY, String(process.pid));
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const answer = github(url, init);
  if (answer) console.log(`[mock-github] ${init?.method ?? "GET"} ${url.origin}${url.pathname} ${answer.status}`);
  if (answer) return answer;
  if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return real(input, init);
  throw new TypeError(`Blocked outbound request to ${url.host} in the GitHub import journey.`);
};
