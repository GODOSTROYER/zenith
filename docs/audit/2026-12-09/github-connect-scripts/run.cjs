/*
 * E2E driver for the Zenith "connect a GitHub repo" flow.
 * usage: node run.cjs <master|pr74> <noapp|app> <baseUrl>
 * Writes screenshots to SHOTS, results to e2e/results-<label>-<phase>.json.
 * github.com navigations are intercepted in the browser and answered with a local
 * stub page (never reaches the network); the stub prints the intercepted URL.
 */
const { chromium } = require("playwright");
const fs = require("node:fs");
const crypto = require("node:crypto");
const [label, phase, BASE] = process.argv.slice(2);
const S = "/tmp/claude-0/s/500616193422/scratchpad/e2e";
const SHOTS = "/home/user/zenith/docs/audit/2026-12-09/shots/github-connect";
const WS = "ws-kepler";
const CB = "/api/platform/v1/github/callback";
const results = [];
let shotNo = { "demo-noapp": 1, noapp: 10, app: 30 }[phase];
const AUTH = phase !== "demo-noapp";
const mint = (who) => require("node:child_process").execFileSync("node", [`${S}/fake-gotrue.cjs`, "--mint", who]).toString();
const rec = (flow, step, data) => { const row = { flow, step, ...data }; results.push(row); console.log(JSON.stringify(row)); };
const save = () => fs.writeFileSync(`${S}/results-${label}-${phase}.json`, JSON.stringify(results, null, 2));
const webhookSecret = () => fs.readFileSync(`${S}/secrets/webhook-secret`, "utf8");
const b64urlSha = (v) => crypto.createHash("sha256").update(v).digest("base64url");
const setMock = (o) => fs.writeFileSync(`${S}/mock-state.json`, JSON.stringify(o));
const mockLog = () => { try { return fs.readFileSync(`${S}/logs/mock-${label}.jsonl`, "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };

async function shot(page, what, opts = {}) {
  const file = `${SHOTS}/${label}-${String(shotNo++).padStart(2, "0")}-${AUTH ? "" : "demo-"}${what}.png`;
  await page.waitForTimeout(opts.wait ?? 600);
  await page.screenshot({ path: file, fullPage: opts.full ?? true });
  return file;
}
async function newContext(browser, who = "admin") {
  const ctx = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 1280, height: 1700 } });
  if (AUTH && who) await ctx.addCookies([{ name: "sb-localhost-auth-token", value: mint(who), domain: "localhost", path: "/", httpOnly: false, secure: false, sameSite: "Lax" }]);
  ctx.githubHits = [];
  await ctx.route(/^https:\/\/github\.com\//, async (route) => {
    const url = route.request().url(); ctx.githubHits.push(url);
    const esc = url.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    await route.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><html><body style="font:15px system-ui;padding:32px;max-width:1100px"><h2 style="color:#b00">E2E STUB &mdash; this is NOT github.com</h2><p>The browser tried to navigate to the URL below. Playwright intercepted it locally (no network).</p><pre style="white-space:pre-wrap;word-break:break-all;background:#f3f3f3;padding:12px">${esc}</pre></body></html>` });
  });
  return ctx;
}
const api = (ctx, method, path, body, extra = {}) => ctx.request.fetch(`${BASE}${path}`, {
  method, maxRedirects: 0, failOnStatusCode: false,
  headers: { "x-zenith-workspace": WS, ...(method !== "GET" ? { origin: BASE, "content-type": "application/json" } : {}), ...extra },
  ...(body !== undefined ? { data: typeof body === "string" ? body : JSON.stringify(body) } : {}),
});
async function info(res) { let text = ""; try { text = (await res.text()).slice(0, 300); } catch {} return { status: res.status(), location: res.headers()["location"], body: text }; }
/** GET a same-origin URL that 303s to github.com: record the hop via the shared-cookie request API, then show the target in the stub. */
async function hop(ctx, page, path) {
  const res = await ctx.request.fetch(`${BASE}${path}`, { method: "GET", maxRedirects: 0, failOnStatusCode: false });
  const out = { status: res.status(), location: res.headers()["location"] };
  if (out.location) await page.goto(new URL(out.location, BASE).href).catch(() => {});
  return out;
}
async function proofCookie(ctx) { return (await ctx.cookies(`${BASE}${CB}`)).find(c => c.name === "zenith-github-install"); }

/** Begin by API (JSON) and return state + cookie. */
async function beginApi(ctx, repository = "e2e-org/private-app", extra = {}) {
  const res = await api(ctx, "POST", "/api/platform/v1/github/binding", { repository, ...extra });
  const i = await info(res);
  let state; try { state = new URL(JSON.parse(i.body).installUrl).searchParams.get("state"); } catch {}
  return { res: i, state, cookie: await proofCookie(ctx), setCookie: res.headers()["set-cookie"] };
}
async function completeApi(ctx, state) {
  const a = await info(await api(ctx, "GET", `${CB}?installation_id=4242&setup_action=install&state=${encodeURIComponent(state)}`));
  const b = await info(await api(ctx, "GET", `${CB}?code=e2ecode${Date.now()}&state=${encodeURIComponent(state)}`));
  return { install: a, code: b };
}
async function bindingState(ctx) { const r = await info(await api(ctx, "GET", "/api/platform/v1/github/binding")); return r; }

async function webhook(ctx, event, payload, { sig = "good", delivery = crypto.randomUUID() } = {}) {
  const raw = JSON.stringify(payload);
  const headers = { "content-type": "application/json", "x-github-event": event, "x-github-delivery": delivery };
  if (sig === "good") headers["x-hub-signature-256"] = "sha256=" + crypto.createHmac("sha256", webhookSecret()).update(raw).digest("hex");
  if (sig === "trimmed") headers["x-hub-signature-256"] = "sha256=" + crypto.createHmac("sha256", webhookSecret().trim()).update(raw).digest("hex");
  if (sig === "wrong") headers["x-hub-signature-256"] = "sha256=" + crypto.createHmac("sha256", "wrong-secret").update(raw).digest("hex");
  const res = await ctx.request.fetch(`${BASE}/api/platform/v1/github/webhook`, { method: "POST", headers, data: raw, failOnStatusCode: false, maxRedirects: 0 });
  return { delivery, ...(await info(res)) };
}

async function phaseNoApp(browser) {
  const ctx = await newContext(browser); const page = await ctx.newPage();
  // Flow 1: entry points
  let r = await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" });
  rec(1, "open /platform/source (no app config)", { url: page.url(), status: r.status(), shot: await shot(page, "source-page-no-app-config") });
  for (const p of ["/", "/onboarding", "/p/atlas", "/p/atlas/repository", "/p/atlas/source", "/p/atlas/settings"]) {
    r = await page.goto(`${BASE}${p}`, { waitUntil: "networkidle" }).catch(e => null);
    const body = await page.locator("body").innerText().catch(() => "");
    rec(1, `entry point ${p}`, { url: page.url(), status: r ? r.status() : "nav-error", mentionsGithub: /github/i.test(body), mentionsRepository: /repositor/i.test(body),
      ...(["/p/atlas/repository", "/onboarding"].includes(p) ? { shot: await shot(page, `entry-${p.replace(/\//g, "_").replace(/^_/, "") || "home"}`) } : {}) });
  }
  // public repo inspection, real network (expected blocked by sandbox proxy)
  await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" });
  const inspectResp = page.waitForResponse(res => res.url().includes("/api/platform/v1/github/inspect"), { timeout: 90_000 }).catch(() => null);
  if (label === "master") {
    await page.getByLabel("Repository (owner/name)", { exact: true }).fill("vercel/next.js");
    await page.getByRole("button", { name: "Inspect source" }).click();
  } else {
    await page.getByLabel("Repository", { exact: true }).selectOption("public").catch(async () => { await page.locator("select").first().selectOption("public"); });
    await page.getByLabel("Public repository (owner/name)").fill("vercel/next.js");
    await page.getByRole("button", { name: "Inspect repository" }).click();
  }
  const ir = await inspectResp;
  await page.waitForTimeout(1500);
  rec(1, "inspect PUBLIC vercel/next.js via real network (sandbox proxy)", { url: ir?.url(), status: ir?.status(), body: ir ? (await ir.text()).slice(0, 200) : "no response", shot: await shot(page, "inspect-public-real-network") });
  // Flow 2a: bind with no app config
  const bindResp = page.waitForResponse(res => res.url().endsWith("/api/platform/v1/github/binding") && res.request().method() === "POST", { timeout: 20_000 }).catch(() => null);
  if (label === "master") {
    await page.getByLabel("Repository (owner/name)", { exact: true }).fill("e2e-org/private-app");
    await page.getByRole("button", { name: "Install and bind repository" }).click();
  } else {
    await page.getByText("Connect a repository by name").click();
    await page.getByLabel("Repository (owner/name)", { exact: true }).fill("e2e-org/private-app");
    const btn = page.getByRole("button", { name: "Install and connect repository" });
    rec(2, "PR74 'Install and connect' enabled without app config?", { enabled: await btn.isEnabled(), connectGithubEnabled: await page.getByRole("button", { name: "Connect GitHub repositories" }).isEnabled() });
    if (await btn.isEnabled()) await btn.click();
  }
  const br = await bindResp;
  await page.waitForTimeout(800);
  rec(2, "UI bind with NO ZENITH_GITHUB_APP_* env", { status: br?.status() ?? "no request (button disabled)", body: br ? (await br.text()).slice(0, 200) : undefined, shot: await shot(page, "bind-no-app-config") });
  r = await page.goto(`${BASE}${CB}`, { waitUntil: "load" });
  rec(2, "callback HTML form (no app config)", { url: page.url(), status: r.status(), shot: await shot(page, "callback-form-no-app-config") });
  rec(2, "GET binding API (no app config)", await bindingState(ctx));
  rec(2, "POST binding API (no app config)", (await beginApi(ctx)).res);
  rec(2, "callback install step with garbage state (no app config)", await info(await api(ctx, "GET", `${CB}?installation_id=4242&setup_action=install&state=abc`)));
  // Flow 5 w/o config
  rec(5, "webhook ping signed, NO app/webhook config", await webhook(ctx, "ping", { zen: "x", hook_id: 1 }));
  // Flow 4: listing routes existence
  for (const p of ["/api/platform/v1/github/discovery", "/api/platform/v1/github/branches?bindingId=x", "/api/platform/v1/github/binding/sync"]) {
    rec(4, `route exists? GET ${p}`, await info(await api(ctx, "GET", p)));
  }
  await ctx.close();
}

async function phaseApp(browser) {
  setMock({});
  const ctx = await newContext(browser); const page = await ctx.newPage();
  const pickerPublic = async (repo) => {
    await page.locator("select").first().selectOption("public");
    await page.getByLabel("Public repository (owner/name)").fill(repo);
    await page.getByRole("button", { name: "Inspect repository" }).click();
  };
  // ---- Flow 1: public repo inspection through mocked GitHub
  await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" });
  rec(2, "source page with fake app config", { url: page.url(), shot: await shot(page, "source-page-fake-app-config") });
  let wait = page.waitForResponse(res => res.url().includes("/github/inspect"), { timeout: 90_000 }).catch(() => null);
  if (label === "master") { await page.getByLabel("Repository (owner/name)", { exact: true }).fill("vercel/next.js"); await page.getByRole("button", { name: "Inspect source" }).click(); }
  else await pickerPublic("vercel/next.js");
  let resp = await wait; await page.waitForTimeout(1200);
  rec(1, "inspect PUBLIC vercel/next.js (mocked GitHub API + codeload tarball)", { status: resp?.status(), body: resp ? (await resp.text()).slice(0, 260) : null, shot: await shot(page, "inspect-public-mocked") });

  // ---- Flow 2b: install flow via UI
  await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" });
  const bindReq = page.waitForResponse(res => res.url().endsWith("/api/platform/v1/github/binding") && res.request().method() === "POST", { timeout: 20_000 });
  if (label === "master") { await page.getByLabel("Repository (owner/name)", { exact: true }).fill("e2e-org/private-app"); await page.getByRole("button", { name: "Install and bind repository" }).click(); }
  else { await page.getByText("Connect a repository by name").click(); await page.getByLabel("Repository (owner/name)", { exact: true }).fill("e2e-org/private-app"); await page.getByRole("button", { name: "Install and connect repository" }).click(); }
  const br = await bindReq;
  await page.waitForURL(/github\.com\/apps\//, { timeout: 20_000 }).catch(() => {});
  const installUrl = page.url();
  const state = new URL(installUrl).searchParams.get("state");
  const ck = await proofCookie(ctx);
  rec(2, "UI 'Install and bind' -> POST /binding -> browser navigates to GitHub install URL", { status: br.status(), setCookie: br.headers()["set-cookie"], navigatedTo: installUrl, cookie: ck && { name: ck.name, httpOnly: ck.httpOnly, secure: ck.secure, sameSite: ck.sameSite, path: ck.path, expiresInS: Math.round(ck.expires - Date.now() / 1000) }, shot: await shot(page, "github-install-redirect-stub") });

  // Callback HTML form POST -> 303 (the form route)
  const formCtx = await newContext(browser); const fp = await formCtx.newPage();
  await fp.goto(`${BASE}${CB}`);
  rec(2, "callback HTML form GET (fake config)", { url: fp.url(), shot: await shot(fp, "callback-form-fake-config") });
  let formRedirect;
  await fp.route(`${BASE}${CB}`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const r = await route.fetch({ maxRedirects: 0 });
    formRedirect = { status: r.status(), location: r.headers()["location"], setCookie: r.headers()["set-cookie"] };
    const esc = String(formRedirect.location).replace(/&/g, "&amp;").replace(/</g, "&lt;");
    await route.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><body style="font:15px system-ui;padding:32px"><h2 style="color:#b00">E2E STUB &mdash; intercepted ${r.status()} redirect (not followed)</h2><pre style="white-space:pre-wrap;word-break:break-all;background:#f3f3f3;padding:12px">Location: ${esc}</pre></body>` });
  });
  await fp.fill("input[name=repository]", "e2e-org/private-app");
  await fp.click("button[type=submit]");
  await fp.waitForTimeout(1500);
  rec(2, "callback HTML form POST repository -> 303", { ...formRedirect, shot: await shot(fp, "callback-form-post-303") });
  await formCtx.close();

  // installation callback -> authorize redirect
  const installHop = await hop(ctx, page, `${CB}?installation_id=4242&setup_action=install&state=${encodeURIComponent(state)}`);
  const auth = new URL(page.url());
  const challengeOk = ck ? auth.searchParams.get("code_challenge") === b64urlSha(ck.value) : null;
  rec(2, "GitHub returns to callback?installation_id&setup_action=install&state -> 303 to OAuth authorize", { ...installHop, client_id: auth.searchParams.get("client_id"), redirect_uri: auth.searchParams.get("redirect_uri"), stateEchoed: auth.searchParams.get("state") === state, code_challenge_method: auth.searchParams.get("code_challenge_method"), challengeIsS256OfCookie: challengeOk, shot: await shot(page, "oauth-authorize-redirect-stub") });

  // code callback -> bind
  let codeHop;
  page.on("response", res => { if (res.url().includes(`${CB}?code=`)) codeHop = { status: res.status(), location: res.headers()["location"] }; });
  const code = "e2ecodeAAA";
  await page.goto(`${BASE}${CB}?code=${code}&state=${encodeURIComponent(state)}`, { waitUntil: "networkidle" });
  rec(2, "callback?code&state -> binding saved", { ...codeHop, finalUrl: page.url(), shot: await shot(page, "callback-code-bound") });
  const replay = await info(await api(ctx, "GET", `${CB}?code=${code}&state=${encodeURIComponent(state)}`));
  rec(2, "NEG reused state (replay the code callback)", replay);
  rec(2, "NEG reused state (replay the installation callback)", await info(await api(ctx, "GET", `${CB}?installation_id=4242&setup_action=install&state=${encodeURIComponent(state)}`)));
  rec(2, "binding API after bind", await bindingState(ctx));
  await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" });
  rec(6, "source page after bind (binding state BEFORE sync/disconnect)", { shot: await shot(page, "source-page-connected") });

  // negative cases
  const a = await beginApi(ctx);
  rec(2, "NEG wrong state (random)", await info(await api(ctx, "GET", `${CB}?installation_id=4242&setup_action=install&state=${crypto.randomBytes(32).toString("base64url")}`)));
  const fresh = await newContext(browser);
  rec(2, "NEG missing cookie (valid state from ctx A, fresh browser B with no cookie)", await info(await api(fresh, "GET", `${CB}?installation_id=4242&setup_action=install&state=${encodeURIComponent(a.state)}`)));
  const b = await beginApi(fresh);
  rec(2, "NEG state from another session (B's cookie + A's state)", await info(await api(fresh, "GET", `${CB}?installation_id=4242&setup_action=install&state=${encodeURIComponent(a.state)}`)));
  rec(2, "control: A's own state still works after those refusals (install step)", await info(await api(ctx, "GET", `${CB}?installation_id=4242&setup_action=install&state=${encodeURIComponent(a.state)}`)));
  rec(2, "NEG code step from B with A's state (after A authorized)", await info(await api(fresh, "GET", `${CB}?code=e2ecodeBBB&state=${encodeURIComponent(a.state)}`)));
  rec(2, "NEG code + installation_id together", await info(await api(ctx, "GET", `${CB}?code=x&installation_id=4242&state=${encodeURIComponent(a.state)}`)));
  rec(2, "NEG error=access_denied", await info(await api(ctx, "GET", `${CB}?error=access_denied&state=${encodeURIComponent(a.state)}`)));
  rec(2, "NEG cross-site POST /binding (Origin: https://evil.example)", await info(await api(ctx, "POST", "/api/platform/v1/github/binding", { repository: "e2e-org/private-app" }, { origin: "https://evil.example" })));
  rec(2, "NEG agent bearer on /binding", await info(await api(ctx, "GET", "/api/platform/v1/github/binding", undefined, { authorization: "Bearer zk_fake" })));
  await fresh.close();
  const otherUser = await newContext(browser, "other");
  rec(2, "NEG different signed-in user (not admin) uses A's state", await info(await api(otherUser, "GET", `${CB}?installation_id=4242&setup_action=install&state=${encodeURIComponent(a.state)}`)));
  rec(2, "NEG different user GET /binding", await info(await api(otherUser, "GET", "/api/platform/v1/github/binding")));
  await otherUser.close();
  const anon = await newContext(browser, null);
  rec(2, "NEG signed-out browser hits callback with A's state", await info(await api(anon, "GET", `${CB}?installation_id=4242&setup_action=install&state=${encodeURIComponent(a.state)}`)));
  await anon.close();

  // ---- Flow 3: private repo access via minted installation token
  const before = mockLog().filter(e => e.url && e.url.includes("access_tokens")).length;
  await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" });
  wait = page.waitForResponse(res => res.url().includes("/github/inspect"), { timeout: 90_000 }).catch(() => null);
  if (label === "master") await page.getByRole("button", { name: "Inspect source" }).click();
  else {
    const opts = await page.locator("select").first().locator("option").allTextContents();
    const val = await page.locator("select").first().locator("option", { hasText: "e2e-org/private-app" }).first().getAttribute("value");
    await page.locator("select").first().selectOption(val);
    await page.getByRole("button", { name: "Inspect repository" }).click();
  }
  resp = await wait; await page.waitForTimeout(1200);
  const inspectBody = resp ? (await resp.text()) : "";
  rec(3, "inspect PRIVATE bound repo (mocked installation token)", { status: resp?.status(), body: inspectBody.slice(0, 300), tokenInResponse: /ghs_|gho_/.test(inspectBody), shot: await shot(page, "inspect-private-bound") });
  wait = page.waitForResponse(res => res.url().includes("/github/inspect"), { timeout: 90_000 }).catch(() => null);
  if (label === "master") await page.getByRole("button", { name: "Inspect source" }).click(); else await page.getByRole("button", { name: "Inspect repository" }).click();
  await wait; await page.waitForTimeout(500);
  const mints = mockLog().filter(e => e.url && e.url.includes("access_tokens"));
  rec(3, "installation tokens minted across two inspections", { mintedDuring: mints.length - before, codeloadAuthKinds: mockLog().filter(e => e.url && e.url.includes("codeload")).map(e => e.auth) });

  // ---- Flow 4: listing / branch selection (PR74 only)
  if (label === "pr74") {
    // branches
    await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" });
    const val = await page.locator("select").first().locator("option", { hasText: "e2e-org/private-app" }).first().getAttribute("value");
    await page.locator("select").first().selectOption(val);
    const brw = page.waitForResponse(res => res.url().includes("/github/branches"), { timeout: 30_000 }).catch(() => null);
    await page.getByRole("button", { name: "Browse branches" }).click();
    const bres = await brw; await page.waitForTimeout(800);
    rec(4, "Browse branches (bound repo)", { status: bres?.status(), body: bres ? (await bres.text()).slice(0, 200) : null, shot: await shot(page, "branches-list") });
    const sel = page.locator("select").nth(1);
    if (await sel.count()) { await sel.selectOption("develop").catch(() => {}); rec(4, "selected branch develop", { refInput: await page.getByLabel("Branch, tag or commit").inputValue().catch(() => "?"), shot: await shot(page, "branch-selected") }); }
    // discovery flow via UI
    await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" });
    const dreq = page.waitForResponse(res => res.url().endsWith("/api/platform/v1/github/discovery") && res.request().method() === "POST", { timeout: 20_000 });
    await page.getByRole("button", { name: "Connect GitHub repositories" }).click();
    const dr = await dreq;
    await page.waitForURL(/github\.com\/apps\//, { timeout: 15_000 }).catch(() => {});
    const dstate = new URL(page.url()).searchParams.get("state");
    rec(4, "Connect GitHub repositories -> POST /discovery -> install URL", { status: dr.status(), navigatedTo: page.url() });
    const dh = await hop(ctx, page, `${CB}?installation_id=4242&setup_action=install&state=${encodeURIComponent(dstate)}`);
    rec(4, "discovery install callback -> authorize", { ...dh, url: page.url().slice(0, 200) });
    await page.goto(`${BASE}${CB}?code=e2ecodeDISC&state=${encodeURIComponent(dstate)}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(1500);
    rec(4, "discovery code callback -> /platform/source?discovery=... repository list", { url: page.url(), shot: await shot(page, "discovery-repo-list") });
    const discUrl = page.url();
    const dsession = new URL(discUrl).searchParams.get("discovery");
    rec(4, "discovery GET q=public", await info(await api(ctx, "GET", `/api/platform/v1/github/discovery?session=${dsession}&q=public`)));
    rec(4, "NEG discovery GET with bogus session", await info(await api(ctx, "GET", `/api/platform/v1/github/discovery?session=bogus`)));
    const other = await newContext(browser);
    rec(4, "discovery session from another browser (same local user in demo mode)", await info(await api(other, "GET", `/api/platform/v1/github/discovery?session=${dsession}`)));
    await other.close();
    // connect public-app from list
    const btn = page.getByRole("button", { name: "Connect e2e-org/public-app" });
    if (await btn.count()) {
      await btn.click();
      await page.waitForURL(/login\/oauth\/authorize/, { timeout: 15_000 }).catch(() => {});
      const st2 = new URL(page.url()).searchParams.get("state");
      rec(4, "Connect from list -> authorize URL", { url: page.url().slice(0, 220) });
      await page.goto(`${BASE}${CB}?code=e2ecodeLIST&state=${encodeURIComponent(st2)}`, { waitUntil: "networkidle" });
      await page.waitForTimeout(1500);
      rec(4, "after second connection: list shows both", { url: page.url(), shot: await shot(page, "two-connections") });
    }
    // project repository page
    await page.goto(`${BASE}/p/atlas/repository`, { waitUntil: "networkidle" });
    await page.waitForTimeout(1500);
    rec(1, "project page /p/atlas/repository", { url: page.url(), shot: await shot(page, "project-repository-page") });
    const ps = await info(await api(ctx, "GET", `/api/platform/v1/github/project-source?projectId=${await projectId(ctx)}`));
    rec(1, "GET project-source API", ps);
    try {
      const pv = await page.locator("select").first().locator("option", { hasText: "e2e-org/private-app" }).first().getAttribute("value", { timeout: 5000 });
      await page.locator("select").first().selectOption(pv);
      const iw = page.waitForResponse(res => res.url().includes("/github/inspect"), { timeout: 60_000 }).catch(() => null);
      await page.getByRole("button", { name: "Inspect repository" }).click();
      await iw; await page.waitForTimeout(1000);
      const attach = page.getByRole("button", { name: /Attach|Update project source/ });
      const pw = page.waitForResponse(res => res.url().includes("/github/project-source") && res.request().method() === "POST", { timeout: 20_000 }).catch(() => null);
      if (await attach.count()) await attach.first().click();
      const pr = await pw; await page.waitForTimeout(1000);
      rec(1, "attach private repo to project atlas", { status: pr?.status(), body: pr ? (await pr.text()).slice(0, 200) : "no request", shot: await shot(page, "project-attach") });
    } catch (e) { rec(1, "project attach failed in driver", { error: String(e).slice(0, 200), shot: await shot(page, "project-attach-error") }); }
  }

  // ---- Flow 5: webhooks
  const ping = { zen: "Keep it logically awesome.", hook_id: 1, hook: { id: 1 } };
  rec(5, "webhook ping, correct HMAC of raw file bytes (incl. trailing newline)", await webhook(ctx, "ping", ping));
  rec(5, "webhook ping, wrong signature", await webhook(ctx, "ping", ping, { sig: "wrong" }));
  rec(5, "webhook ping, no signature", await webhook(ctx, "ping", ping, { sig: "none" }));
  const d1 = crypto.randomUUID();
  rec(5, "webhook ping, delivery X (1st)", await webhook(ctx, "ping", ping, { delivery: d1 }));
  rec(5, "webhook ping, delivery X replayed", await webhook(ctx, "ping", ping, { delivery: d1 }));
  const removed = { action: "removed", installation: { id: 4242, app_id: 12345 }, sender: { id: 77 }, repository_selection: "selected", repositories_added: [], repositories_removed: [{ id: 900001, full_name: "e2e-org/private-app" }] };
  const d2 = crypto.randomUUID();
  rec(5, "webhook installation_repositories.removed (private-app), wrong sig", await webhook(ctx, "installation_repositories", removed, { sig: "wrong", delivery: d2 }));
  rec(5, "binding after wrong-sig removal", await bindingState(ctx));
  rec(5, "webhook installation_repositories.removed (private-app), correct sig", await webhook(ctx, "installation_repositories", removed, { delivery: d2 }));
  rec(5, "webhook same delivery replayed (same body)", await webhook(ctx, "installation_repositories", removed, { delivery: d2 }));
  rec(5, "webhook same delivery id, different body", await webhook(ctx, "installation_repositories", { ...removed, sender: { id: 78 } }, { delivery: d2 }));
  rec(5, "binding after signed removal", await bindingState(ctx));
  await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" });
  rec(5, "source page after webhook revocation", { shot: await shot(page, "revoked-by-webhook") });
  rec(5, "NEG inspect revoked repo (no public fallback)", await info(await api(ctx, "GET", `/api/platform/v1/github/inspect?repository=e2e-org/private-app&ref=HEAD`)));

  // rebind
  const rb = await beginApi(ctx); const rc = await completeApi(ctx, rb.state);
  rec(6, "re-bind private-app after webhook revocation", { begin: rb.res.status, install: rc.install.status, code: rc.code.status, codeLocation: rc.code.location });
  rec(6, "binding after re-bind", await bindingState(ctx));

  // ---- Flow 6: re-sync
  if (label === "pr74") {
    await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" });
    let vbtn = page.getByRole("button", { name: "Verify access to e2e-org/private-app" });
    let sw = page.waitForResponse(res => res.url().includes("/binding/sync"), { timeout: 30_000 }).catch(() => null);
    await vbtn.click(); let sres = await sw; await page.waitForTimeout(1000);
    rec(6, "Verify access (sync) - healthy installation", { status: sres?.status(), body: sres ? (await sres.text()).slice(0, 200) : null, shot: await shot(page, "sync-verified") });
    setMock({ suspended: true });
    sw = page.waitForResponse(res => res.url().includes("/binding/sync"), { timeout: 30_000 }).catch(() => null);
    await page.getByRole("button", { name: "Verify access to e2e-org/private-app" }).click(); sres = await sw; await page.waitForTimeout(1000);
    rec(6, "Verify access (sync) - installation suspended on GitHub (mock)", { status: sres?.status(), body: sres ? (await sres.text()).slice(0, 200) : null, shot: await shot(page, "sync-suspended") });
    rec(6, "binding after failed sync", await bindingState(ctx));
    setMock({});
  } else {
    rec(6, "re-sync route on master", await info(await api(ctx, "POST", "/api/platform/v1/github/binding/sync", { version: 1 })));
  }

  // ---- Flow 6: disconnect via UI
  await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" });
  rec(6, "before disconnect", { binding: (await bindingState(ctx)).body, shot: await shot(page, "before-unbind") });
  const uw = page.waitForResponse(res => res.url().includes("/binding/unbind"), { timeout: 20_000 }).catch(() => null);
  if (label === "master") await page.getByRole("button", { name: "Unbind repository" }).click();
  else { await page.getByRole("button", { name: "Stop workspace access to e2e-org/private-app" }).click(); await page.waitForTimeout(300); await shot(page, "unbind-confirm"); await page.getByRole("button", { name: "Confirm stop access" }).click(); }
  const ur = await uw; await page.waitForTimeout(1500);
  rec(6, "disconnect via UI (unbind route)", { status: ur?.status(), body: ur ? (await ur.text()).slice(0, 200) : null, after: (await bindingState(ctx)).body, shot: await shot(page, "after-unbind") });
  rec(6, "NEG stale-version unbind replay", await info(await api(ctx, "POST", "/api/platform/v1/github/binding/unbind", label === "master" ? { version: 1 } : { version: 1, bindingId: "x" })));

  // rebind then revoke via callback page form
  const rb2 = await beginApi(ctx); const rc2 = await completeApi(ctx, rb2.state);
  rec(6, "re-bind before callback-form revoke", { install: rc2.install.status, code: rc2.code.status });
  await page.goto(`${BASE}${CB}`, { waitUntil: "load" });
  rec(6, "callback page with revoke form (connected)", { shot: await shot(page, "callback-page-revoke-form") });
  let revokeHop;
  page.on("response", res => { if (res.url() === `${BASE}${CB}` && res.request().method() === "POST") revokeHop = { status: res.status() }; });
  const revokeBtn = page.getByRole("button", { name: "Revoke source access" });
  if (await revokeBtn.count()) { await revokeBtn.click(); await page.waitForLoadState("load"); }
  rec(6, "callback page revoke form submit", { ...revokeHop, url: page.url(), hasRevokeForm: (await revokeBtn.count()) > 0, after: (await bindingState(ctx)).body, shot: await shot(page, "callback-revoke-result") });
  await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" });
  rec(6, "final source page", { shot: await shot(page, "final-state") });
  await ctx.close();
}
async function projectId(ctx) {
  try { const r = await api(ctx, "GET", "/api/bootstrap"); const j = await r.json(); const p = (j.projects || j.data?.projects || []).find(x => x.slug === "atlas"); return p?.id ?? "atlas"; } catch { return "atlas"; }
}

(async () => {
  // All non-localhost traffic goes to a dead proxy: the browser can never reach real github.com,
  // even on server 303 redirects (which page.route does not intercept).
  const browser = await chromium.launch({ proxy: { server: "http://127.0.0.1:9", bypass: "localhost,127.0.0.1" } });
  try { if (phase !== "app") await phaseNoApp(browser); else await phaseApp(browser); }
  catch (e) { rec("driver", "ERROR", { error: String(e.stack || e).slice(0, 800) }); }
  finally { save(); await browser.close(); }
})();
