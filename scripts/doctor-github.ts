/**
 * `npm run doctor` GitHub App check, kept apart from scripts/doctor.ts so it can
 * be tested without running the whole doctor.
 *
 * It reads only file METADATA (lstat): never a key, client secret or webhook
 * secret byte, so nothing secret can reach the terminal. The rules mirror what
 * the server enforces when it reads the files (src/lib/sources/github/app.ts and
 * webhook.ts); the server stays the authority, this only explains a refusal
 * before an operator meets it as a 503.
 */
import fs from "node:fs";
import path from "node:path";

export type GithubCheckStatus = "ok" | "info" | "warn";
export interface GithubCheck { label: string; status: GithubCheckStatus; detail: string; fix?: string }

export const GITHUB_APP_SETUP_DOC = "docs/platform/operations/GITHUB-APP-SETUP.md";
const APP_VARS = [
  "ZENITH_GITHUB_APP_ID",
  "ZENITH_GITHUB_APP_PRIVATE_KEY_FILE",
  "ZENITH_GITHUB_APP_CLIENT_ID",
  "ZENITH_GITHUB_APP_CLIENT_SECRET_FILE",
  "ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE",
] as const;

export interface GithubCheckDeps {
  env?: Readonly<Record<string, string | undefined>>;
  lstat?: (file: string) => fs.Stats;
  platform?: NodeJS.Platform;
  uid?: number;
}

const isLoopback = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "[::1]";

/** Problems with ZENITH_PLATFORM_ORIGIN as the exact public origin GitHub redirects back to. */
export function originProblem(raw: string): string | undefined {
  if (!raw) return "ZENITH_PLATFORM_ORIGIN is unset, so the OAuth redirect_uri follows the request's Host header and GitHub refuses it unless it matches the registered callback";
  let url: URL;
  try { url = new URL(raw); } catch { return "ZENITH_PLATFORM_ORIGIN is not a URL"; }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url.hostname))) return "ZENITH_PLATFORM_ORIGIN must use https (plain http is accepted only for a loopback host)";
  if (url.origin !== raw) return `ZENITH_PLATFORM_ORIGIN must be exactly an origin with no path, query or trailing slash (expected ${url.origin})`;
  return undefined;
}

export function githubAppCheck(deps: GithubCheckDeps = {}): GithubCheck {
  const env = deps.env ?? process.env;
  const lstat = deps.lstat ?? ((file: string) => fs.lstatSync(file));
  const posix = (deps.platform ?? process.platform) !== "win32";
  const uid = deps.uid ?? process.getuid?.();
  const get = (key: string) => (env[key] ?? "").trim();
  const label = "GitHub App";
  const fix = `See ${GITHUB_APP_SETUP_DOC}.`;

  const set = APP_VARS.filter((key) => get(key));
  if (!set.length)
    return {
      label,
      status: "info",
      detail: "not configured. Public GitHub repositories can still be inspected; connecting private repositories is shown as unavailable until an operator sets the ZENITH_GITHUB_APP_* variables.",
      fix: `Optional. ${fix}`,
    };

  const problems: string[] = [];
  const missing = APP_VARS.filter((key) => !get(key));
  if (missing.length)
    problems.push(`missing ${missing.join(", ")} (an execution-worker host needs only ZENITH_GITHUB_APP_ID and ZENITH_GITHUB_APP_PRIVATE_KEY_FILE)`);

  const appId = get("ZENITH_GITHUB_APP_ID");
  if (appId && !/^[1-9]\d{0,15}$/.test(appId)) problems.push("ZENITH_GITHUB_APP_ID must be the numeric App ID");
  const clientId = get("ZENITH_GITHUB_APP_CLIENT_ID");
  if (clientId && !/^[A-Za-z0-9._-]{1,100}$/.test(clientId)) problems.push("ZENITH_GITHUB_APP_CLIENT_ID has characters a GitHub client ID never has");

  const checkFile = (key: string, webhook: boolean) => {
    const file = get(key);
    if (!file) return;
    if (!path.isAbsolute(file)) { problems.push(`${key} must be an absolute path`); return; }
    let stat: fs.Stats;
    try { stat = lstat(file); } catch { problems.push(`${key} names a file that does not exist or cannot be read by this user`); return; }
    if (stat.isSymbolicLink()) { problems.push(`${key} is a symlink; the server refuses symlinks, so point it at the regular file`); return; }
    if (!stat.isFile()) { problems.push(`${key} is not a regular file`); return; }
    if (stat.nlink !== 1) problems.push(`${key} has ${stat.nlink} hard links; the server requires exactly one`);
    if (posix) {
      if ((stat.mode & 0o077) !== 0) problems.push(`${key} has mode ${(stat.mode & 0o777).toString(8).padStart(4, "0")}; use 0600 (or 0400), no group or other bits`);
      if (uid !== undefined && stat.uid !== uid) problems.push(`${key} is not owned by the user running this check (uid ${uid}); the server requires the service user to own it`);
    }
    if (webhook) {
      if (stat.size < 32 || stat.size > 4096) problems.push(`${key} is ${stat.size} bytes; the webhook secret must be 32 to 4096 printable bytes`);
      if (posix) {
        try {
          const parent = lstat(path.dirname(file));
          if (!parent.isDirectory() || (parent.mode & 0o7777) !== 0o700) problems.push(`${key} must sit in a directory with mode 0700`);
        } catch { problems.push(`${key}'s directory cannot be inspected`); }
      }
    }
  };
  checkFile("ZENITH_GITHUB_APP_PRIVATE_KEY_FILE", false);
  checkFile("ZENITH_GITHUB_APP_CLIENT_SECRET_FILE", false);
  checkFile("ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE", true);

  const origin = originProblem(get("ZENITH_PLATFORM_ORIGIN"));
  if (origin) problems.push(origin);

  if (problems.length) return { label, status: "warn", detail: `configured with problems: ${problems.join("; ")}. GitHub App features refuse (503) until fixed.`, fix };
  return { label, status: "ok", detail: `App ${appId} configured; key, client secret and webhook secret files pass the ownership and mode checks (contents not read).` };
}
