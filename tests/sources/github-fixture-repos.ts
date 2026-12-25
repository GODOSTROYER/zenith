/** GitHub's HTTP answers for the fixture repositories. Mocked; nothing here contacts GitHub. */
import { api, json } from "./fixtures";
import { FIXTURE_COMMIT, MONOREPO_FILES, NO_DOCKERFILE_FILES, tarball, treesFor } from "./github-fixture-data";

export { FIXTURE_COMMIT } from "./github-fixture-data";
export type FixtureKind = "monorepo" | "no-dockerfile" | "archived" | "empty";
/** GitHub's answers for acme/app shaped as one of the fixture repositories. */
export function githubRepository(kind: FixtureKind, options: { private?: boolean } = {}) {
  const files = kind === "no-dockerfile" ? NO_DOCKERFILE_FILES : kind === "empty" ? {} : MONOREPO_FILES;
  const base = api(), archive = tarball(files), trees = treesFor(FIXTURE_COMMIT, files), requests: string[] = [];
  const impl = base.getMockImplementation()!;
  return { files, requests, impl: async (url: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const value = String(url);
    requests.push(`${init?.method ?? "GET"} ${value}`);
    if (value === "https://api.github.com/repos/acme/app") return json({ id: 99, name: "app", full_name: "acme/app", private: options.private ?? true, archived: kind === "archived", owner: { login: "acme" }, default_branch: "main", permissions: { admin: true } });
    if (value.startsWith("https://api.github.com/repos/acme/app/branches?")) return json(kind === "empty" ? [] : [{ name: "main", protected: true, commit: { sha: FIXTURE_COMMIT } }, { name: "release", protected: false, commit: { sha: FIXTURE_COMMIT } }]);
    if (value.startsWith("https://api.github.com/repos/acme/app/commits/")) return kind === "empty" ? json({ message: "Git Repository is empty." }, 409) : new Response(FIXTURE_COMMIT);
    if (value === `https://codeload.github.com/acme/app/tar.gz/${FIXTURE_COMMIT}`) return new Response(new Uint8Array(archive));
    const prefix = "https://api.github.com/repos/acme/app/git/trees/";
    if (value.startsWith(prefix)) return json(trees[value.slice(prefix.length)] ?? { truncated: false, tree: [] });
    return impl(url, init);
  } };
}
