#!/usr/bin/env node
/**
 * Prove, against a running dashboard, that an invited account can create a
 * workspace and an uninvited one can neither create nor read one.
 *
 * Sessions are supplied at run time as the Cookie header of two signed-in test
 * accounts, only through the environment, and are never printed:
 *
 *   ZENITH_CHECK_URL=https://zenith.example.com \
 *   ZENITH_CHECK_INVITED_COOKIE='...' ZENITH_CHECK_UNINVITED_COOKIE='...' \
 *   node scripts/ops/admission-check.mjs
 *
 * It CREATES one workspace for the invited account, named "admission-check ...".
 * Exit: 0 all passed, 1 a check failed, 2 bad configuration, 3 nothing failed
 * but a check was not run.
 */
import { pathToFileURL } from "node:url";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const WAITING = /waiting for access/i;

export async function check(config, fetcher = fetch) {
  const { origin, invited, uninvited } = config;
  const results = [];
  const record = (id, title, status, detail) => results.push({ id, title, status, detail });

  async function call(cookie, route, init = {}) {
    try {
      const response = await fetcher(origin + route, {
        ...init, redirect: "manual", signal: AbortSignal.timeout(20_000),
        headers: { cookie, origin, "sec-fetch-site": "same-origin", ...(init.body ? { "content-type": "application/json" } : {}) },
      });
      const body = await response.json().catch(() => null);
      return { status: response.status, body };
    } catch { return { status: 0, body: null }; }
  }
  const refused = (answer) => answer.status === 403 && WAITING.test(answer.body?.error?.message ?? "");
  const create = (cookie) => call(cookie, "/api/workspace", { method: "POST", body: JSON.stringify({ name: `admission-check ${new Date().toISOString().slice(0, 19)}` }) });

  // A dead or wrong cookie is refused for the wrong reason, which would prove
  // nothing, so each session is confirmed before it is used.
  async function session(label, cookie, waiting) {
    const { status, body } = await call(cookie, "/api/me");
    const id = `session.${label}`, title = `The ${label} session is signed in ${waiting ? "and waiting" : "and admitted"}`;
    if (status !== 200 || body?.signedIn !== true) {
      record(id, title, "not_run", `No signed-in session (HTTP ${status}). Sign in again and copy a fresh Cookie header.`);
      return false;
    }
    if (body.waitlistRequired !== waiting) {
      record(id, title, "failed", waiting ? "This account is admitted: the app does not refuse it." : "This account is still waiting. Admit it first.");
      return false;
    }
    record(id, title, "passed", "Confirmed.");
    return true;
  }
  const uninvitedReady = await session("uninvited", uninvited, true);
  const invitedReady = await session("invited", invited, false);

  let workspaceId;
  if (!invitedReady) record("invited.create", "Invited account creates a workspace", "not_run", "No usable invited session.");
  else {
    const answer = await create(invited);
    workspaceId = answer.status === 201 ? answer.body?.workspace?.id : undefined;
    record("invited.create", "Invited account creates a workspace", workspaceId ? "passed" : "failed",
      workspaceId ? `Created workspace ${workspaceId}; delete it when you are done.` : `HTTP ${answer.status}.`);
  }

  if (!uninvitedReady) {
    record("uninvited.create", "Uninvited account cannot create a workspace", "not_run", "No usable uninvited session.");
    record("uninvited.read", "Uninvited account cannot read workspaces", "not_run", "No usable uninvited session.");
    return results;
  }
  const attempt = await create(uninvited);
  record("uninvited.create", "Uninvited account cannot create a workspace", refused(attempt) ? "passed" : "failed",
    refused(attempt) ? "Refused: waiting for access." : `Not refused as waiting (HTTP ${attempt.status}).`);

  const own = await call(uninvited, "/api/bootstrap");
  const other = workspaceId && await call(`${uninvited}; zenith-workspace=${workspaceId}`, "/api/bootstrap");
  if (!refused(own) || (other && !refused(other)))
    record("uninvited.read", "Uninvited account cannot read workspaces", "failed", `Not refused as waiting (HTTP ${!refused(own) ? own.status : other.status}).`);
  else if (!other)
    record("uninvited.read", "Uninvited account cannot read workspaces", "not_run", "Its own read was refused, but no invited workspace was created to try to read.");
  else record("uninvited.read", "Uninvited account cannot read workspaces", "passed", "Refused, including for the invited account's new workspace.");
  return results;
}

export function readConfig(env) {
  const raw = env.ZENITH_CHECK_URL?.trim();
  let url;
  try { url = new URL(raw); } catch { throw new Error("Set ZENITH_CHECK_URL to the dashboard's address."); }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname)))
    throw new Error("ZENITH_CHECK_URL must be https (http only on this machine).");
  const invited = env.ZENITH_CHECK_INVITED_COOKIE?.trim(), uninvited = env.ZENITH_CHECK_UNINVITED_COOKIE?.trim();
  if (!invited || !uninvited) throw new Error("Set ZENITH_CHECK_INVITED_COOKIE and ZENITH_CHECK_UNINVITED_COOKIE.");
  if (invited === uninvited) throw new Error("The two sessions must belong to two different accounts.");
  return { origin: url.origin, invited, uninvited };
}

export async function main(env = process.env, out = console, fetcher = fetch) {
  let config;
  try { config = readConfig(env); }
  catch (error) { out.error(error.message); return 2; }
  const results = await check(config, fetcher);
  for (const result of results) out.log(`${result.status === "not_run" ? "NOT RUN" : result.status.toUpperCase()}  ${result.title}: ${result.detail}`);
  const count = (status) => results.filter((result) => result.status === status).length;
  out.log(`\n${count("passed")} passed, ${count("failed")} failed, ${count("not_run")} not run.`);
  if (count("failed")) return 1;
  return count("not_run") ? 3 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
