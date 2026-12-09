/* eslint-disable -- standalone local E2E harness (Playwright + fetch mock), not application code */
/*
 * Browser E2E for fix/github-connect on a local production build.
 * usage: node e2e.cjs <noapp|app> <baseUrl>
 * - Chromium runs behind a dead proxy (127.0.0.1:9) that only bypasses localhost,
 *   so no browser request can reach the internet; github.com navigations are
 *   answered by a local stub page that simulates GitHub's redirect back.
 * - The server's GitHub HTTP calls are answered by mock-github.cjs (NODE_OPTIONS preload).
 */
const { chromium } = require("playwright");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const [phase, BASE] = process.argv.slice(2);
const S = "/tmp/claude-0/s/218918631836/scratchpad/e2e";
const SHOTS = "/home/user/zenith/docs/fixes/2026-12-09/shots/github-connect";
const CB = "/api/platform/v1/github/callback";
fs.mkdirSync(SHOTS, { recursive: true });
let n = phase === "noapp" ? 1 : 10;
const results = [];
const rec = (step, data = {}) => { const row = { phase, step, ...data }; results.push(row); console.log(JSON.stringify(row)); };
const mint = who => execFileSync("node", [`${S}/fake-gotrue.cjs`, "--mint", who]).toString();
async function shot(page, what) {
  await page.waitForTimeout(700);
  const file = `${SHOTS}/${String(n++).padStart(2, "0")}-${what}.png`;
  await page.screenshot({ path: file, fullPage: true });
  return file.replace("/home/user/zenith/", "");
}
const githubHits = [];
async function context(browser) {
  const ctx = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 1280, height: 1100 } });
  await ctx.addCookies([{ name: "sb-localhost-auth-token", value: mint("admin"), domain: "localhost", path: "/", sameSite: "Lax" }]);
  await ctx.route(url => !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url.href), async route => {
    const url = new URL(route.request().url());
    githubHits.push(url.href);
    if (url.hostname !== "github.com") return route.abort();
    const state = url.searchParams.get("state") ?? "";
    let next = null, title = "Simulated GitHub page";
    if (/^\/apps\/[^/]+\/installations\/new$/.test(url.pathname)) { title = "Simulated: install the Zenith GitHub App"; next = `${BASE}${CB}?installation_id=4242&setup_action=install&state=${encodeURIComponent(state)}`; }
    if (url.pathname === "/login/oauth/authorize") { title = "Simulated: authorize the Zenith GitHub App"; next = `${BASE}${CB}?code=e2e${Date.now()}&state=${encodeURIComponent(state)}`; }
    const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    await route.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><html><body style="font:15px system-ui;padding:32px;max-width:1000px">
      <p style="color:#b00;font-weight:600">LOCAL E2E STUB &mdash; this is not github.com; no network request left this machine.</p>
      <h2>${esc(title)}</h2><p>Requested URL:</p><pre style="white-space:pre-wrap;word-break:break-all;background:#f3f3f3;padding:12px">${esc(url.href)}</pre>
      ${next ? `<p><a id="continue" href="${esc(next)}" style="display:inline-block;padding:10px 16px;background:#1f883d;color:#fff;border-radius:6px;text-decoration:none">Continue (GitHub redirects back to Zenith)</a></p>` : ""}
    </body></html>` });
  });
  return ctx;
}
const mockLog = () => { try { return fs.readFileSync(`${S}/logs/mock-${phase}.jsonl`, "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
async function waitResp(page, part, method = "GET", action) {
  const p = page.waitForResponse(r => r.url().includes(part) && (method === "ANY" || r.request().method() === method), { timeout: 60_000 });
  await action();
  const r = await p; let body = ""; try { body = (await r.text()).slice(0, 300); } catch {}
  return { status: r.status(), body };
}

async function nativeSelect(page, label) {
  const option = label === "Repository" ? "option[value=public]" : "option[value=develop]";
  return page.locator("select[data-select-native]").filter({ has: page.locator(option) }).first();
}
// Follow same-origin hops by request (shares the context's cookies); show cross-origin targets in the page.
async function follow(page, url) {
  for (let i = 0; i < 5; i++) {
    const target = new URL(url, BASE);
    if (target.origin !== BASE) { await page.goto(target.href); return target.href; }
    const r = await page.context().request.get(target.href, { maxRedirects: 0, failOnStatusCode: false });
    const loc = r.headers()["location"];
    if (r.status() >= 300 && r.status() < 400 && loc) { url = loc; continue; }
    await page.goto(target.href, { waitUntil: "networkidle" }); return target.href;
  }
}
async function noapp(page) {
  await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" });
  const connect = page.getByRole("button", { name: "Connect GitHub repositories" });
  rec("source page, App not configured", { connectEnabled: await connect.isEnabled(), callout: await page.getByText("GitHub App not configured").first().isVisible().catch(() => false), shot: await shot(page, "noapp-source-not-configured") });
  await (await nativeSelect(page, "Repository")).selectOption("public", { force: true });
  await page.getByLabel("Public repository (owner/name)").fill("e2e-org/public-app");
  let r = await waitResp(page, "/github/inspect", "ANY", () => page.getByRole("button", { name: "Inspect repository" }).click()).catch(e => ({ error: String(e) }));
  rec("inspect public repo without App (anonymous API)", { ...r, shot: await shot(page, "noapp-public-inspect-ok") });
  await page.getByLabel("Public repository (owner/name)").fill("e2e-org/does-not-exist");
  r = await waitResp(page, "/github/inspect", "ANY", () => page.getByRole("button", { name: "Inspect repository" }).click()).catch(e => ({ error: String(e) }));
  rec("inspect missing public repo -> distinct not-found error", { ...r, shot: await shot(page, "noapp-public-not-found") });
  await page.getByLabel("Public repository (owner/name)").fill("e2e-org/private-app");
  r = await waitResp(page, "/github/inspect", "ANY", () => page.getByRole("button", { name: "Inspect repository" }).click()).catch(e => ({ error: String(e) }));
  rec("inspect private repo as public (GitHub hides it: 404 + install hint)", { ...r, shot: await shot(page, "noapp-private-as-public") });
}

async function app(page) {
  await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" });
  rec("source page, App configured", { connectEnabled: await page.getByRole("button", { name: "Connect GitHub repositories" }).isEnabled(), shot: await shot(page, "app-source-configured") });
  await (await nativeSelect(page, "Repository")).selectOption("public", { force: true });
  await page.getByLabel("Public repository (owner/name)").fill("e2e-org/public-app");
  const pub = await waitResp(page, "/github/inspect", "ANY", () => page.getByRole("button", { name: "Inspect repository" }).click());
  rec("inspect public repo with App configured (client-credential API calls)", { status: pub.status, shot: await shot(page, "app-public-inspect-authenticated") });
  // 1. install
  await page.getByRole("button", { name: "Connect GitHub repositories" }).click();
  await page.waitForURL(/github\.com\/apps\//, { timeout: 20_000 });
  rec("install: browser sent to GitHub App install page", { url: page.url(), shot: await shot(page, "app-install-github-stub") });
  await follow(page, await page.locator("#continue").getAttribute("href"));
  await page.waitForURL(/github\.com\/login\/oauth\/authorize/, { timeout: 20_000 });
  const authorize = new URL(page.url());
  rec("install callback -> OAuth authorize (PKCE)", { code_challenge_method: authorize.searchParams.get("code_challenge_method"), redirect_uri: authorize.searchParams.get("redirect_uri"), shot: await shot(page, "app-oauth-authorize-stub") });
  await follow(page, await page.locator("#continue").getAttribute("href"));
  await page.waitForURL(/\/platform\/source\?discovery=/, { timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  // 2. list repos
  await page.getByRole("button", { name: "Search" }).click().catch(() => {});
  await page.getByRole("button", { name: "Connect e2e-org/private-app" }).waitFor({ timeout: 20_000 });
  rec("list repositories from the installation", { shot: await shot(page, "app-discovery-list") });
  await page.getByRole("button", { name: "Connect e2e-org/private-app" }).click();
  await page.waitForURL(/github\.com\/login\/oauth\/authorize/, { timeout: 20_000 });
  await follow(page, await page.locator("#continue").getAttribute("href"));
  await page.waitForURL(/\/platform\/source/, { timeout: 30_000 });
  await page.waitForLoadState("networkidle"); await page.waitForTimeout(1200);
  const binding = await page.request.get(`${BASE}/api/platform/v1/github/binding`, { headers: { "x-zenith-workspace": "ws-kepler" } });
  rec("repository connected", { binding: (await binding.text()).slice(0, 400), shot: await shot(page, "app-connected") });
  // 3. pick a branch
  const repoSelect = await nativeSelect(page, "Repository");
  const value = await repoSelect.locator("option", { hasText: "e2e-org/private-app" }).first().getAttribute("value");
  await repoSelect.selectOption(value, { force: true });
  await waitResp(page, "/github/branches", "ANY", () => page.getByRole("button", { name: "Browse branches" }).click());
  await (await nativeSelect(page, "Available branches")).selectOption("develop", { force: true });
  rec("branches listed, 'develop' picked", { ref: await page.getByLabel("Branch, tag or commit").inputValue(), shot: await shot(page, "app-branch-picked") });
  const insp = await waitResp(page, "/github/inspect", "ANY", () => page.getByRole("button", { name: "Inspect repository" }).click());
  rec("inspect private repo at develop", { status: insp.status, shot: await shot(page, "app-inspected") });
  // 4. attach to project
  await page.goto(`${BASE}/p/atlas/repository`, { waitUntil: "networkidle" }); await page.waitForTimeout(800);
  const sel = await nativeSelect(page, "Repository");
  await sel.selectOption(await sel.locator("option", { hasText: "e2e-org/private-app" }).first().getAttribute("value"), { force: true });
  await waitResp(page, "/github/branches", "ANY", () => page.getByRole("button", { name: "Browse branches" }).click());
  await (await nativeSelect(page, "Available branches")).selectOption("develop", { force: true });
  await waitResp(page, "/github/inspect", "ANY", () => page.getByRole("button", { name: "Inspect repository" }).click());
  const attach = await waitResp(page, "/github/project-source", "ANY", () => page.getByRole("button", { name: /Attach to project|Update project source/ }).click());
  await page.waitForTimeout(800);
  rec("attach repository to project atlas", { ...attach, shot: await shot(page, "app-project-attached") });
  await page.reload({ waitUntil: "networkidle" });
  rec("project page after reload", { shot: await shot(page, "app-project-attached-reload") });
  // 5. sync
  await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" });
  const sync = await waitResp(page, "/github/binding/sync", "ANY", () => page.getByRole("button", { name: "Verify access to e2e-org/private-app" }).click());
  rec("sync (Verify access)", { ...sync, shot: await shot(page, "app-synced") });
  // 6. disconnect
  await page.getByRole("button", { name: "Stop workspace access to e2e-org/private-app" }).click();
  rec("disconnect confirmation", { shot: await shot(page, "app-disconnect-confirm") });
  const un = await waitResp(page, "/github/binding/unbind", "ANY", () => page.getByRole("button", { name: "Confirm stop access" }).click());
  await page.waitForTimeout(1000);
  rec("disconnected", { ...un, shot: await shot(page, "app-disconnected") });
  const log = mockLog();
  rec("server-side GitHub calls (mock log summary)", {
    userTokenRevokes: log.filter(e => e.method === "DELETE" && /\/applications\/.+\/token$/.test(e.url || "")).length,
    userInstallationProofs: log.filter(e => /\/user\/installations(\?|$)/.test(e.url || "")).length,
    publicCallsWithBasic: log.filter(e => e.auth === "client-basic" && /api\.github\.com\/repos/.test(e.url || "")).length,
  });
}

(async () => {
  const browser = await chromium.launch({ proxy: { server: "http://127.0.0.1:9", bypass: "localhost,127.0.0.1" } });
  const ctx = await context(browser); const page = await ctx.newPage();
  try { if (phase === "noapp") await noapp(page); else await app(page); }
  catch (e) { rec("FAILED", { error: String(e).slice(0, 500), shot: await shot(page, "failure").catch(() => null) }); process.exitCode = 1; }
  rec("non-localhost browser requests (all stubbed or aborted locally)", { count: githubHits.length, hosts: [...new Set(githubHits.map(u => new URL(u).hostname))] });
  fs.writeFileSync(`${S}/results-${phase}.json`, JSON.stringify(results, null, 2));
  await browser.close();
})();
