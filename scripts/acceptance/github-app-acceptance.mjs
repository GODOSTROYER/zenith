#!/usr/bin/env node
/**
 * Records a live GitHub App run: install, select repositories, import, revoke, and a second workspace being refused.
 * Follow scripts/acceptance/github-app-acceptance.md. The owner does every step in a browser; this script only reads
 * Zenith (GET requests) at each checkpoint and writes what it saw.
 *
 *   node scripts/acceptance/github-app-acceptance.mjs --origin https://zenith.example.com --workspace <id> --project <id> \
 *     --other-workspace <id> --cookies <private file> --other-cookies <private file> --receipt <new file>
 *
 * The cookie files are read into memory, sent only to --origin, and never written, printed or hashed. The receipt keeps
 * counts, states, commit ids and short digests of names, and is refused if it would contain a cookie value.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

export const STEPS = [
  { id: "before", ask: "Before you start: the repository is not connected to the first workspace yet." },
  { id: "connected", ask: "Install the GitHub App on ONLY the test repositories, then connect one on the Source page." },
  { id: "imported", ask: "Import it into the project, choose the app folder, and stop on the review page. Do not deploy." },
  { id: "confirmed", ask: "Read the open points on the review page and confirm them. Do not deploy." },
  { id: "denied", ask: "Nothing to do. The second person's session is checked against the first workspace's connection." },
  { id: "revoked", ask: "On GitHub, remove the repository from the installation (or uninstall the App). Wait for the Source page to say access was revoked." },
];
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const short = value => createHash("sha256").update(`zenith-acceptance:${value}`).digest("hex").slice(0, 12);

export function parse(args) {
  const out = {};
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i]?.replace(/^--/, "");
    if (!["origin", "workspace", "project", "other-workspace", "cookies", "other-cookies", "receipt"].includes(name) || !args[i + 1] || out[name]) throw new Error("usage: see scripts/acceptance/github-app-acceptance.md");
    out[name] = args[i + 1];
  }
  for (const name of ["origin", "workspace", "project", "other-workspace", "cookies", "other-cookies", "receipt"]) if (!out[name]) throw new Error(`--${name} is required`);
  const url = new URL(out.origin), local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.origin !== out.origin || (url.protocol !== "https:" && !local)) throw new Error("--origin must be an https origin without a path");
  for (const name of ["workspace", "project", "other-workspace"]) if (!ID.test(out[name])) throw new Error(`--${name} is not an id`);
  if (out.workspace === out["other-workspace"]) throw new Error("The second workspace must be a different one");
  if (fs.existsSync(out.receipt)) throw new Error("The receipt file already exists");
  return out;
}

/** A regular file only its owner can read. Its content never leaves this process except as the Cookie header. */
export function privateFile(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || (process.platform !== "win32" && (stat.mode & 0o077) !== 0)) throw new Error(`${path.basename(file)} must be a regular file that only you can read (chmod 600)`);
  const value = fs.readFileSync(file, "utf8").trim();
  if (!value || /[\r\n]/.test(value) || value.length > 16_384) throw new Error(`${path.basename(file)} must hold one Cookie header value`);
  return value;
}

async function read(session, route) {
  const response = await session.fetch(`${session.origin}/api/platform/v1/github/${route}`, { headers: { cookie: session.cookie, "x-zenith-workspace": session.workspace, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(60_000) });
  let body; try { body = await response.json(); } catch { body = undefined; }
  return { status: response.status, body: response.ok ? body : undefined };
}

/** What Zenith says right now, reduced to values that identify nothing private. */
export async function observe(session, project) {
  const [binding, source, review] = [await read(session, "binding"), await read(session, `project-source?projectId=${project}`), await read(session, `build-draft?projectId=${project}`)];
  return {
    binding: { status: binding.status, appConfigured: binding.body?.appConfigured === true, connections: (binding.body?.bindings ?? []).map(b => ({ connection: short(b.bindingId), repository: short(`${b.owner}/${b.repo}`), state: b.state, revokedReason: b.revokedReason ?? null })) },
    source: { status: source.status, attached: Boolean(source.body?.source), revoked: source.body?.source?.revoked === true },
    review: { status: review.status, services: (review.body?.services ?? []).map(s => ({ service: short(s.serviceId), commit: /^[a-f0-9]{40}$/.test(s.commitSha ?? "") ? s.commitSha : null, dockerfile: Boolean(s.dockerfile), inspected: s.status === "inspected", openPoints: s.questions?.length ?? 0, confirmed: Boolean(s.acknowledged), access: s.access?.state ?? null })) },
  };
}

/** Another workspace asks for this connection on every read route. Only a refusal counts. */
export async function deniedReads(other, target) {
  const routes = { branches: `branches?bindingId=${target.bindingId}`, inspect: `inspect?repository=${target.repository}&accessKind=installed&ref=HEAD&detail=1`, "build-draft": `build-draft?projectId=${target.project}`, "project-source": `project-source?projectId=${target.project}` };
  const out = {};
  for (const [name, route] of Object.entries(routes)) out[name] = (await read(other, route)).status;
  const own = await read(other, "binding");
  return { statuses: out, ownListStatus: own.status, seesConnection: (own.body?.bindings ?? []).some(b => b.bindingId === target.bindingId) };
}

export function judge(id, seen, seenBefore = {}) {
  const connected = s => s.binding.connections.filter(c => c.state === "connected");
  const services = seen.review?.services ?? [];
  switch (id) {
    case "before": return seen.binding.status === 200 && seen.binding.appConfigured && connected(seen).length === 0;
    case "connected": return connected(seen).length >= 1 && connected(seen).length > connected(seenBefore.before).length;
    case "imported": return seen.source.attached && !seen.source.revoked && services.length > 0 && services.every(s => s.commit && s.dockerfile && s.inspected && s.access === "connected");
    case "confirmed": return services.length > 0 && services.every(s => s.commit && (s.openPoints === 0 || s.confirmed));
    case "denied": return seen.ownListStatus === 200 && !seen.seesConnection && Object.values(seen.statuses).every(status => status === 403 || status === 404);
    case "revoked": return services.length > 0 && services.every(s => s.access === "revoked") && seen.binding.connections.some(c => c.state === "revoked" && c.revokedReason && c.revokedReason !== "user_unbind");
    default: return false;
  }
}

export async function record(options, { fetchImpl = fetch, ready, now = () => new Date().toISOString() }) {
  const cookie = privateFile(options.cookies), otherCookie = privateFile(options["other-cookies"]);
  if (cookie === otherCookie) throw new Error("The two sessions must belong to different people");
  const first = { origin: options.origin, workspace: options.workspace, cookie, fetch: fetchImpl }, other = { origin: options.origin, workspace: options["other-workspace"], cookie: otherCookie, fetch: fetchImpl };
  const steps = [], seenBefore = {};
  for (const step of STEPS) {
    await ready(step);
    let seen;
    if (step.id === "denied") {
      const list = await read(first, "binding"), live = (list.body?.bindings ?? []).find(b => b.state === "connected");
      seen = live ? await deniedReads(other, { bindingId: live.bindingId, repository: `${live.owner}/${live.repo}`, project: options.project }) : { statuses: {}, ownListStatus: 0, seesConnection: false, note: "no live connection to test" };
    } else seen = await observe(first, options.project);
    seenBefore[step.id] = seen;
    const passed = seen.note ? false : judge(step.id, seen, seenBefore);
    steps.push({ id: step.id, at: now(), result: passed ? "passed" : "failed", seen });
    if (!passed) break;
  }
  const passed = steps.length === STEPS.length && steps.every(s => s.result === "passed");
  const receipt = { format: "zenith.github-app-acceptance.v1", mode: "live-owner-run", originDigest: short(options.origin), workspaceDigest: short(options.workspace), otherWorkspaceDigest: short(options["other-workspace"]), result: passed ? "passed" : "failed",
    notRun: STEPS.slice(steps.length).map(s => s.id), steps, doesNotProve: ["a build or deployment", "GitHub webhook delivery timing", "that source already uploaded to a cloud account was deleted"] };
  const text = `${JSON.stringify(receipt, null, 2)}\n`;
  const secrets = [cookie, otherCookie].flatMap(value => [value, ...value.split(/;\s*/).map(pair => pair.slice(pair.indexOf("=") + 1))]).filter(value => value.length >= 8);
  if (secrets.some(value => text.includes(value))) throw new Error("Refused to write a receipt that contains a session value");
  fs.writeFileSync(options.receipt, text, { flag: "wx", mode: 0o600 });
  return receipt;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const options = parse(process.argv.slice(2));
    const receipt = await record(options, { ready: async step => { await terminal.question(`\n[${step.id}] ${step.ask}\nPress Enter when it is done. `); } });
    console.log(`\n${receipt.result === "passed" ? "Passed" : `Failed at "${receipt.steps.at(-1).id}"`}. Receipt: ${options.receipt}`);
    process.exitCode = receipt.result === "passed" ? 0 : 1;
  } catch (error) { console.error(error instanceof Error ? error.message : "The run could not be recorded."); process.exitCode = 2; }
  finally { terminal.close(); }
}
