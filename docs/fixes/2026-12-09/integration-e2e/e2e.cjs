/* eslint-disable -- standalone local E2E harness (Playwright), not application code */
/*
 * Integration E2E for integration/prod-2026-12-09 on an auth-on production build (next start :3400,
 * local Supabase + Mailpit, mock GitHub preloaded on the server). ONE script, ONE browser:
 *   main context  = the signed-up user (TOTP enrolled in step 2 -> AAL2 for the rest of steps 2-6)
 *   aal1 context  = the same user signed in again WITHOUT completing the TOTP challenge (steps 7-8)
 * Browser egress: Chromium is pointed at a dead proxy (127.0.0.1:9) that bypasses only localhost/127.0.0.1,
 * and every non-localhost request is intercepted: github.com navigations get a local stub page that simulates
 * GitHub's redirect back; everything else is aborted.
 * Every step is screenshotted at 1440x900 and 390x844 (deviceScaleFactor 2, same page resized).
 * usage: BASE=http://localhost:3400 node e2e.cjs
 */
// The preinstalled global Playwright (its browsers are in /opt/pw-browsers); the repo pins another version.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

const BASE = process.env.BASE || "http://localhost:3400";
const HERE = __dirname;
const SHOTS = path.resolve(HERE, "../shots/integration");
const DL = path.join(HERE, "download");
const MOCK_LOG = process.env.MOCK_GITHUB_LOG || "";
const CB = "/api/platform/v1/github/callback";
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(DL, { recursive: true });

const RUN = Date.now().toString(36);
const EMAIL = `int-${RUN}@example.test`;
const PASSWORD = `Int-e2e-${crypto.randomBytes(6).toString("hex")}!`;
const PROJECT = `Integration ${RUN}`;

/* ------------------------------------------------------------ results ------------------------------------------------------------ */
const steps = [];
let current;
function begin(id, name) { current = { id, name, status: "pass", checks: [], errors: [], shots: [], notes: [] }; steps.push(current); console.log(`\n== ${id} ${name}`); }
function check(label, ok, detail) { current.checks.push({ label, ok: !!ok, ...(detail !== undefined ? { detail } : {}) }); if (!ok) current.status = "fail"; console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${detail !== undefined ? " :: " + JSON.stringify(detail).slice(0, 300) : ""}`); }
function note(text) { current.notes.push(text); console.log("  note:", String(text).slice(0, 400)); }
function fail(label, e) { const msg = String((e && e.message) || e).split("\n").slice(0, 6).join(" | ").slice(0, 900); current.errors.push(`${label}: ${msg}`); current.status = "fail"; console.log(`  FAIL ${label}: ${msg}`); }
async function attempt(label, fn) { try { return await fn(); } catch (e) { fail(label, e); return undefined; } }
function save() {
  const out = { base: BASE, run: RUN, email: EMAIL, finishedAt: new Date().toISOString(), browserEgress: egress, steps };
  fs.writeFileSync(path.join(HERE, "results.json"), JSON.stringify(out, null, 2));
}

/* ------------------------------------------------------------ helpers ------------------------------------------------------------ */
const DESKTOP = { width: 1440, height: 900 }, MOBILE = { width: 390, height: 844 };
async function shot(page, name, { full = false } = {}) {
  try {
    await page.waitForTimeout(900);
    const d = path.join(SHOTS, `${name}-desktop.png`), m = path.join(SHOTS, `${name}-mobile.png`);
    await page.screenshot({ path: d, fullPage: full });
    await page.setViewportSize(MOBILE); await page.waitForTimeout(900);
    await page.screenshot({ path: m, fullPage: full });
    await page.setViewportSize(DESKTOP); await page.waitForTimeout(400);
    current && current.shots.push(`${name}-desktop.png`, `${name}-mobile.png`);
  } catch (e) { console.log("  shot failed", name, String(e).slice(0, 200)); await page.setViewportSize(DESKTOP).catch(() => {}); }
}
function totp(secret, t = Date.now()) {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = "";
  for (const c of secret.replace(/=+$/, "").replace(/\s+/g, "").toUpperCase()) bits += a.indexOf(c).toString(2).padStart(5, "0");
  const key = []; for (let i = 0; i + 8 <= bits.length; i += 8) key.push(parseInt(bits.slice(i, i + 8), 2));
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = crypto.createHmac("sha1", Buffer.from(key)).update(counter).digest(); const o = h[19] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, "0");
}
async function mailLink(to) {
  for (let i = 0; i < 45; i++) {
    const r = await (await fetch("http://127.0.0.1:54324/api/v1/search?query=" + encodeURIComponent("to:" + to))).json();
    if (r.messages && r.messages.length) {
      const m = await (await fetch("http://127.0.0.1:54324/api/v1/message/" + r.messages[0].ID)).json();
      return (m.HTML || m.Text).match(/https?:\/\/[^"'\s<>]+/g).map((s) => s.replace(/&amp;/g, "&")).find((l) => /verify|token/.test(l));
    }
    await new Promise((res) => setTimeout(res, 1000));
  }
  throw new Error("no confirmation mail in Mailpit for " + to);
}
function curl(token) {
  try { return execFileSync("curl", ["-s", "-w", "\nHTTP %{http_code}", "-H", `Authorization: Bearer ${token}`, `${BASE}/api/platform/v1/operations`]).toString(); }
  catch (e) { return String(e); }
}
const httpCode = (out) => (/HTTP (\d{3})\s*$/.exec(out.trim()) || [])[1];
const nativeSelect = (page, optionSelector) => page.locator("select[data-select-native]").filter({ has: page.locator(optionSelector) }).first();
async function waitResp(page, part, action, method = "ANY", timeout = 90_000) {
  const p = page.waitForResponse((r) => r.url().includes(part) && (method === "ANY" || r.request().method() === method), { timeout });
  p.catch(() => {});
  await action();
  const r = await p; let body = ""; try { body = (await r.text()).slice(0, 500); } catch {}
  return { status: r.status(), body };
}
async function follow(page, url) {
  for (let i = 0; i < 6; i++) {
    const target = new URL(url, BASE);
    if (target.origin !== new URL(BASE).origin) { await page.goto(target.href); return target.href; }
    const r = await page.context().request.get(target.href, { maxRedirects: 0, failOnStatusCode: false });
    const loc = r.headers()["location"];
    if (r.status() >= 300 && r.status() < 400 && loc) { url = loc; continue; }
    await page.goto(target.href, { waitUntil: "networkidle" }); return target.href;
  }
}
async function goto(page, p) { await page.goto(BASE + p, { waitUntil: "load" }); await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {}); }
const visible = (loc) => loc.first().isVisible().catch(() => false);
async function textOf(loc) { try { return (await loc.first().innerText({ timeout: 5000 })).replace(/\s+/g, " ").trim(); } catch { return ""; } }

async function act(page, actionId, input, scope) {
  return page.evaluate(async ([id, inp, sc]) => {
    const res = await fetch(`/api/actions/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input: inp, mode: "execute", scope: sc }) });
    return { status: res.status, body: (await res.text()).slice(0, 20000) };
  }, [actionId, input, scope || {}]);
}

/* ------------------------------------------------------------ egress guard ------------------------------------------------------------ */
const egress = [];
async function guard(ctx) {
  await ctx.route((url) => !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url.href), async (route) => {
    const url = new URL(route.request().url());
    egress.push({ host: url.hostname, path: url.pathname, handled: url.hostname === "github.com" ? "stub" : "abort" });
    if (url.hostname !== "github.com") return route.abort();
    const state = url.searchParams.get("state") ?? "";
    let next = null, title = "Simulated GitHub page";
    if (/^\/apps\/[^/]+\/installations\/new$/.test(url.pathname)) { title = "Simulated: install the Zenith GitHub App"; next = `${BASE}${CB}?installation_id=4242&setup_action=install&state=${encodeURIComponent(state)}`; }
    if (url.pathname === "/login/oauth/authorize") { title = "Simulated: authorize the Zenith GitHub App"; next = `${BASE}${CB}?code=int${Date.now()}&state=${encodeURIComponent(state)}`; }
    const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    await route.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body style="font:15px system-ui;padding:24px;max-width:1000px">
      <p style="color:#b00;font-weight:600">LOCAL E2E STUB &mdash; this is not github.com; no network request left this machine.</p>
      <h2>${esc(title)}</h2><p>Requested URL:</p><pre style="white-space:pre-wrap;word-break:break-all;background:#f3f3f3;padding:12px">${esc(url.href)}</pre>
      ${next ? `<p><a id="continue" href="${esc(next)}" style="display:inline-block;padding:10px 16px;background:#1f883d;color:#fff;border-radius:6px;text-decoration:none">Continue (GitHub redirects back to Zenith)</a></p>` : ""}
    </body></html>` });
  });
}
async function newContext(browser) {
  const ctx = await browser.newContext({ viewport: DESKTOP, deviceScaleFactor: 2, acceptDownloads: true });
  await guard(ctx);
  return ctx;
}

/* ------------------------------------------------------------ the run ------------------------------------------------------------ */
const state = {};
(async () => {
  const browser = await chromium.launch({ proxy: { server: "http://127.0.0.1:9", bypass: "localhost,127.0.0.1" } });
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 300)); });
  try {
    await step1(page); save();
    await step2(page); save();
    await step3(page); save();
    await step4(page); save();
    await step5(page); save();
    await step6(page); save();
    await step6b(page); save();
    const ctx2 = await newContext(browser);
    const p2 = await ctx2.newPage();
    await step7(p2); save();
    await step8(p2); save();
    await ctx2.close();
  } catch (e) { fail("unhandled", e); }
  begin("egress", "No browser request left localhost");
  check("every non-localhost browser request was stubbed (github.com) or aborted", egress.every((e) => e.handled === "stub" || e.handled === "abort"), { count: egress.length, hosts: [...new Set(egress.map((e) => e.host))] });
  if (MOCK_LOG && fs.existsSync(MOCK_LOG)) {
    const lines = fs.readFileSync(MOCK_LOG, "utf8").trim().split("\n").map((l) => { try { return JSON.parse(l); } catch { return {}; } });
    note(`server-side GitHub calls answered by the mock: ${lines.filter((l) => l.url).length} (${[...new Set(lines.filter((l) => l.url).map((l) => new URL(l.url).hostname))].join(", ")})`);
  }
  note(`browser console errors (main context): ${consoleErrors.length}${consoleErrors.length ? " e.g. " + consoleErrors.slice(0, 3).join(" || ") : ""}`);
  save();
  await browser.close();
  const failed = steps.filter((s) => s.status !== "pass").map((s) => s.id);
  console.log("\nRESULT", failed.length ? "FAILED: " + failed.join(", ") : "ALL PASS");
})().catch((e) => { console.error(e); save(); process.exit(1); });

/* 1. sign up -> confirm by email -> onboarding -> workspace */
async function step1(page) {
  begin("1", "Sign up, confirm email (Mailpit), onboarding, workspace");
  note(`account ${EMAIL}`);
  await attempt("signup form", async () => {
    await goto(page, "/signup");
    await page.getByLabel("Name").fill("Ines Integration");
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await shot(page, "01a-signup");
    await page.locator("button[type=submit]").click();
    await page.waitForTimeout(2500);
    await shot(page, "01b-check-inbox");
  });
  await attempt("confirm link", async () => {
    const link = await mailLink(EMAIL);
    check("confirmation mail delivered to Mailpit", !!link, link && link.replace(/token=[^&]+/, "token=<redacted>"));
    await page.goto(link); await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(2000);
    check("confirmed and signed in -> /onboarding", /\/onboarding/.test(page.url()), page.url());
    await shot(page, "01c-confirmed-onboarding");
  });
  await attempt("create workspace", async () => {
    if (!/\/onboarding/.test(page.url())) await goto(page, "/onboarding");
    await page.getByLabel("Workspace name").fill(`Integration Co ${RUN}`);
    await page.getByRole("button", { name: "Create workspace" }).click();
    await page.waitForURL(/step=2/, { timeout: 30_000 });
    await page.waitForLoadState("networkidle").catch(() => {});
    check("workspace created, onboarding step 2", /step=2/.test(page.url()), page.url());
    await shot(page, "01d-workspace-created");
  });
  await attempt("choose simulation + blank project", async () => {
    await page.getByRole("radio", { name: /Explore a simulation/ }).click();
    await page.getByRole("button", { name: /^Continue with/ }).click();
    await page.waitForURL(/step=3/, { timeout: 30_000 });
    const blank = page.getByRole("button", { name: /^Blank/ }).or(page.getByText("Blank", { exact: true }));
    await blank.first().click();
    await page.getByLabel("Project name").fill(PROJECT);
    await shot(page, "01e-onboarding-project");
    await page.getByRole("button", { name: "Create editable project" }).click();
    await page.waitForURL(/step=4|\/p\//, { timeout: 60_000 });
    await page.waitForLoadState("networkidle").catch(() => {});
    check("project created from onboarding", true, page.url());
    await shot(page, "01f-onboarding-oriented");
  });
  await attempt("find project", async () => {
    const me = await page.evaluate(async () => (await fetch("/api/bootstrap")).json());
    const proj = (me.projects || []).find((p) => p.name === PROJECT) || (me.projects || [])[0];
    state.workspaceId = me.workspace && me.workspace.id;
    state.slug = proj && proj.slug; state.projectId = proj && proj.id;
    const env = (me.environments || []).find((e) => e.projectId === state.projectId);
    state.envId = env && env.id; state.envName = env && env.name;
    note(`environment ${state.envName} (${state.envId}) class=${env && env.class}`);
    check("workspace + project visible in /api/bootstrap", !!(state.workspaceId && state.slug), { workspace: state.workspaceId, slug: state.slug });
    await goto(page, "/overview");
    await shot(page, "01g-overview");
  });
}

/* 2. API key: TOTP enrol (AAL2) -> create in UI -> curl 200 -> revoke in UI -> curl 401 */
async function step2(page) {
  begin("2", "API key: TOTP enrol, create in UI, curl 200, revoke in UI, curl 401");
  await attempt("TOTP enrol", async () => {
    await goto(page, "/account/mfa/enrol");
    await page.getByRole("button", { name: "Set up authenticator" }).click();
    await page.locator("#mfa-setup-key").waitFor({ timeout: 20_000 });
    state.totpSecret = await page.locator("#mfa-setup-key").inputValue();
    await shot(page, "02a-mfa-enrol");
    await page.locator("#mfa-code").fill(totp(state.totpSecret));
    await page.getByRole("button", { name: "Verify authenticator" }).click();
    await page.waitForTimeout(3000); await page.waitForLoadState("networkidle").catch(() => {});
    check("\"Authenticator verified\" shown (session now AAL2)", await visible(page.getByRole("heading", { name: "Authenticator verified" })), page.url());
    await shot(page, "02b-mfa-enrolled");
  });
  let token;
  await attempt("create key", async () => {
    await goto(page, "/account#api-keys");
    const card = page.getByTestId("api-keys-card");
    await card.waitFor({ timeout: 20_000 }); await card.scrollIntoViewIfNeeded();
    await page.getByTestId("api-key-create").first().click();
    await page.getByTestId("api-key-name").fill("integration-ci");
    await page.getByTestId("api-key-scope-deploy").check().catch(() => {});
    await shot(page, "02c-api-key-create");
    await page.getByTestId("api-key-submit").click();
    await page.getByTestId("api-key-secret").waitFor({ timeout: 20_000 });
    token = (await page.getByTestId("api-key-secret").innerText()).trim();
    check("copy-once secret shown with zk_ shape", /^zk_[A-Z2-7]{16}_[A-Za-z0-9_-]{43}$/.test(token), token.slice(0, 19) + "…");
    await shot(page, "02d-api-key-secret-once");
    await page.getByTestId("api-key-done").click(); await page.waitForTimeout(800);
  });
  if (token) {
    const before = curl(token);
    check("curl /api/platform/v1/operations with the key -> 200", httpCode(before) === "200", before.split(token).join("<key>").slice(-240));
    await attempt("revoke key", async () => {
      await goto(page, "/account#api-keys");
      await page.getByTestId("api-key-row").first().waitFor({ timeout: 20_000 });
      await page.getByTestId("api-key-row").first().scrollIntoViewIfNeeded();
      await shot(page, "02e-api-key-listed");
      await page.getByTestId("api-key-revoke").first().click();
      await page.getByTestId("api-key-revoke-confirm").waitFor({ timeout: 10_000 });
      await shot(page, "02f-api-key-revoke-confirm");
      await page.getByTestId("api-key-revoke-confirm").click();
      await page.locator('[data-testid="api-key-row"][data-status="revoked"]').first().waitFor({ timeout: 20_000 });
      check("row shows revoked", true);
      await shot(page, "02g-api-key-revoked");
    });
    const after = curl(token);
    check("same curl after revoke -> 401", httpCode(after) === "401", after.split(token).join("<key>").slice(-240));
  }
}

/* 3. GitHub connect (mocked App) -> list repos -> pick a branch -> attach to the project */
async function step3(page) {
  begin("3", "Connect GitHub (mock App), list repos, pick a branch, attach to project");
  await attempt("source page", async () => {
    await goto(page, "/platform/source");
    const connect = page.getByRole("button", { name: "Connect GitHub repositories" });
    await connect.waitFor({ timeout: 30_000 });
    check("Connect GitHub repositories enabled (App configured)", await connect.isEnabled());
    await shot(page, "03a-source-app-configured");
  });
  await attempt("install + authorize", async () => {
    await page.getByRole("button", { name: "Connect GitHub repositories" }).click();
    await page.waitForURL(/github\.com\/apps\//, { timeout: 30_000 });
    await shot(page, "03b-github-install-stub");
    await follow(page, await page.locator("#continue").getAttribute("href"));
    await page.waitForURL(/github\.com\/login\/oauth\/authorize/, { timeout: 30_000 });
    const authorize = new URL(page.url());
    check("install callback -> OAuth authorize with PKCE S256", authorize.searchParams.get("code_challenge_method") === "S256", authorize.searchParams.get("redirect_uri"));
    await shot(page, "03c-github-authorize-stub");
    await follow(page, await page.locator("#continue").getAttribute("href"));
    await page.waitForURL(/\/platform\/source/, { timeout: 30_000 });
    await page.waitForLoadState("networkidle").catch(() => {});
  });
  await attempt("list repositories", async () => {
    await page.getByRole("button", { name: "Search" }).click({ timeout: 5000 }).catch(() => {});
    await page.getByRole("button", { name: "Connect e2e-org/private-app" }).waitFor({ timeout: 30_000 });
    check("installation repositories listed", true, ["e2e-org/private-app", "e2e-org/public-app"]);
    await shot(page, "03d-repos-listed");
    await page.getByRole("button", { name: "Connect e2e-org/private-app" }).click();
    await page.waitForURL(/github\.com\/login\/oauth\/authorize/, { timeout: 30_000 });
    await follow(page, await page.locator("#continue").getAttribute("href"));
    await page.waitForURL(/\/platform\/source/, { timeout: 30_000 });
    await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1500);
    const binding = await page.evaluate(async () => { const r = await fetch("/api/platform/v1/github/binding"); return { status: r.status, body: (await r.text()).slice(0, 400) }; });
    check("repository bound to the workspace", binding.status === 200 && /private-app/.test(binding.body), binding);
    await shot(page, "03e-repo-connected");
  });
  await attempt("pick a branch + attach", async () => {
    await goto(page, `/p/${state.slug}/repository`); await page.waitForTimeout(800);
    const sel = nativeSelect(page, "option[value=public]");
    const value = await sel.locator("option", { hasText: "e2e-org/private-app" }).first().getAttribute("value");
    await sel.selectOption(value, { force: true });
    const br = await waitResp(page, "/github/branches", () => page.getByRole("button", { name: "Browse branches" }).click());
    check("branches listed", br.status === 200, br.status);
    await nativeSelect(page, "option[value=develop]").selectOption("develop", { force: true });
    const ref = await page.getByLabel("Branch, tag or commit").inputValue().catch(() => "");
    check("branch 'develop' picked", ref === "develop", ref);
    await shot(page, "03f-branch-picked");
    const insp = await waitResp(page, "/github/inspect", () => page.getByRole("button", { name: "Inspect repository" }).click());
    check("inspect private repo at develop", insp.status === 200, insp.status === 200 ? 200 : insp);
    const attach = await waitResp(page, "/github/project-source", () => page.getByRole("button", { name: /Attach to project|Update project source/ }).click());
    check("attach repository to project", attach.status >= 200 && attach.status < 300, attach.status < 300 ? attach.status : attach);
    await page.waitForTimeout(1000);
    await page.reload({ waitUntil: "networkidle" });
    await shot(page, "03g-project-attached", { full: true });
  });
}

/* 4. Source analysis (no ANTHROPIC key) -> deploy plan shown -> Apply to project */
async function step4(page) {
  begin("4", "Source analysis (no model key), deploy plan, Apply to project");
  await attempt("analyse", async () => {
    await goto(page, "/platform/source");
    const sel = nativeSelect(page, "option[value=public]");
    const value = await sel.locator("option", { hasText: "e2e-org/private-app" }).first().getAttribute("value");
    await sel.selectOption(value, { force: true });
    await waitResp(page, "/github/branches", () => page.getByRole("button", { name: "Browse branches" }).click()).catch(() => {});
    await nativeSelect(page, "option[value=develop]").selectOption("develop", { force: true }).catch(() => {});
    const r = await waitResp(page, "/github/inspect", () => page.getByRole("button", { name: "Inspect repository" }).click());
    let plan; try { plan = JSON.parse(r.body); } catch {}
    check("inspect 200", r.status === 200, r.status);
    await page.waitForTimeout(1200);
    const proposed = await visible(page.getByText(/Proposed plan|proposed plan|Decisions left to you/));
    check("deploy plan shown (services / proposed plan)", proposed);
    const services = await textOf(page.getByRole("region", { name: /Services/i }).or(page.locator("section", { hasText: "Services" })));
    note("plan text: " + services.slice(0, 300));
    await shot(page, "04a-analysis-plan", { full: true });
  });
  await attempt("apply to project", async () => {
    const existing = page.getByRole("radio", { name: "Existing project" }).or(page.getByRole("button", { name: "Existing project" }));
    await existing.first().click();
    const sel = page.locator("select[data-select-native]").filter({ has: page.locator(`option[value="${state.projectId}"]`) }).first();
    await sel.selectOption(state.projectId, { force: true });
    await page.getByRole("button", { name: "Review changes" }).click();
    await page.getByRole("button", { name: /^(Replace working copy|Create project)$/ }).waitFor({ timeout: 60_000 });
    await shot(page, "04b-apply-review");
    await page.getByRole("button", { name: /^(Replace working copy|Create project)$/ }).click();
    await page.getByText("Plan applied").waitFor({ timeout: 60_000 });
    check("plan applied to the project", true, await textOf(page.getByText("Plan applied").locator("..")));
    await shot(page, "04c-applied");
  });
}

/* 5. placement compare (6 clouds, snapshot catalog) -> Use this cloud */
async function step5(page) {
  begin("5", "Placement compare across AWS/GCP/Azure/DigitalOcean/Hetzner/Fly, Use this cloud");
  await attempt("compare placement", async () => {
    await goto(page, "/platform/placement");
    const projSel = page.locator("label", { hasText: "Project" }).locator("select").first();
    if (await projSel.count()) await projSel.selectOption({ label: PROJECT }).catch(() => {});
    await page.locator("label", { hasText: "User region" }).locator("select").selectOption("europe");
    await page.getByText("Also explore unconnected clouds").click();
    const r = await waitResp(page, "/api/", () => page.getByRole("button", { name: "Compare placement" }).click(), "POST", 120_000).catch((e) => ({ status: 0, body: String(e) }));
    await page.getByRole("button", { name: /^Use this cloud: / }).first().waitFor({ timeout: 120_000 });
    const labels = await page.getByRole("button", { name: /^Use this cloud: / }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
    check("placement candidates offered", labels.length > 0, labels.slice(0, 8));
    if (r.status && r.status >= 400) note("compare request status " + r.status + " " + r.body.slice(0, 200));
    await shot(page, "05a-placement-compare", { full: true });
  });
  await attempt("VM prices across six clouds (snapshot)", async () => {
    const respP = page.waitForResponse((x) => x.url().includes("compute-recommendations") && x.request().method() === "POST", { timeout: 120_000 });
    await page.getByRole("button", { name: "Compare VM prices" }).click();
    const resp = await respP; let body = {}; try { body = await resp.json(); } catch {}
    check("compute-recommendations 200", resp.status() === 200, resp.status());
    const provs = (body.result && body.result.providers) || {};
    const summary = Object.fromEntries(Object.entries(provs).map(([k, v]) => [k, { considered: v.considered, eligible: v.eligible, best: v.best ? `${v.best.offer && v.best.offer.region} ${v.best.offer && (v.best.offer.machineType || v.best.offer.name || v.best.offer.id)} $${v.best.monthlyComparedUsd || v.best.monthlyComputeUsd}` : null }]));
    fs.writeFileSync(path.join(HERE, "compute-recommendations-providers.json"), JSON.stringify({ catalog: body.catalog && { source: body.catalog.source, snapshot: body.catalog.snapshot && { capturedOn: body.catalog.snapshot.capturedOn, providers: body.catalog.snapshot.providers } }, providers: summary }, null, 2));
    const six = ["aws", "gcp", "azure", "digitalocean", "hetzner", "fly"];
    check("API priced all six clouds from the snapshot (result.providers[*].best)", six.every((k) => provs[k] && provs[k].best), summary);
    check("catalog source is the public price snapshot", /snapshot/.test((body.catalog && body.catalog.source) || ""), body.catalog && body.catalog.source);
    const table = page.getByRole("region", { name: "VM prices compared" });
    await table.waitFor({ timeout: 30_000 });
    const text = await textOf(table);
    const want = { AWS: /AWS/, GCP: /GCP|Google/, Azure: /Azure/, DigitalOcean: /DigitalOcean/, Hetzner: /Hetzner/, Fly: /Fly/ };
    const seen = Object.entries(want).filter(([, re]) => re.test(text)).map(([k]) => k);
    // The UI table lists the top-10 cheapest offers (computeRequestBody limit 10), not a best-per-cloud row.
    check("UI table shows rows for all six clouds", seen.length === 6, { seenInTable: seen });
    const snap = await visible(page.getByText(/snapshot/i));
    check("labelled as public price snapshot", snap);
    await table.scrollIntoViewIfNeeded();
    await shot(page, "05b-vm-prices-six-clouds");
  });
  await attempt("use this cloud", async () => {
    const tgt = page.getByLabel("Target environment");
    const opts = await tgt.locator("option").allInnerTexts().catch(() => []);
    note("environments: " + opts.join(", "));
    await page.getByRole("radio", { name: /Zenith-managed \(your cloud\)/ }).first().click().catch(() => {});
    const aws = page.getByRole("button", { name: /^Use this cloud: AWS/ }).first();
    const btn = (await aws.count()) ? aws : page.getByRole("button", { name: /^Use this cloud: / }).first();
    state.cloudLabel = await btn.getAttribute("aria-label");
    await btn.click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor({ timeout: 30_000 });
    let confirm = dialog.getByRole("button", { name: /^(Use this cloud|Stage placement)$/ });
    await confirm.waitFor({ timeout: 60_000 }); await page.waitForTimeout(1500);
    await shot(page, "05c-use-this-cloud-review");
    if ((await confirm.innerText()).includes("Stage")) { await confirm.click(); await page.waitForTimeout(2000); confirm = page.getByRole("dialog").getByRole("button", { name: "Use this cloud" }); await confirm.waitFor({ timeout: 60_000 }); await page.waitForTimeout(1500); }
    await confirm.click();
    await page.getByText("Review the deploy plan").waitFor({ timeout: 60_000 });
    check("environment target set", true, state.cloudLabel);
    await shot(page, "05d-target-set");
    const env = await page.evaluate(async (pid) => { const r = await fetch(`/api/projects/${pid}`).catch(() => null); return r ? r.status : 0; }, state.projectId);
    void env;
  });
}

/* 6. management modes: manual (download + inspect), Zenith-managed (gaps), fully managed (requirements) */
async function step6(page) {
  begin("6", "Management modes: manual (OpenTofu download), Zenith-managed (gaps), fully managed (requirements)");
  const choose = async (mode) => {
    await goto(page, `/p/${state.slug}/deploys`);
    const panel = page.locator("section[data-mode-panel]").first();
    await panel.waitFor({ timeout: 30_000 });
    const details = panel.locator("details").first();
    if (!(await details.getAttribute("open").catch(() => null) !== null)) await panel.locator("summary").first().click();
    await panel.locator(`button[role=radio][data-mode="${mode}"]`).first().click();
    const dialog = page.getByRole("dialog"); await dialog.waitFor({ timeout: 20_000 });
    await dialog.getByRole("button", { name: "Choose this mode" }).waitFor({ timeout: 30_000 }); await page.waitForTimeout(1000);
    return dialog;
  };
  const confirmMode = async (dialog, mode) => {
    await dialog.getByRole("button", { name: "Choose this mode" }).click();
    await page.waitForTimeout(2000);
    await goto(page, `/p/${state.slug}/deploys`);
    const m = await page.locator("section[data-mode-panel]").first().getAttribute("data-mode-panel");
    check(`mode stored: ${mode}`, m === mode, m);
  };
  await attempt("manual", async () => {
    const dialog = await choose("manual");
    await shot(page, "06a-manual-review");
    await confirmMode(dialog, "manual");
    const dl = page.getByRole("button", { name: /Download OpenTofu workspace/ }).first();
    await dl.scrollIntoViewIfNeeded();
    await shot(page, "06b-manual-panel");
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 90_000 }), dl.click()]);
    const file = path.join(DL, download.suggestedFilename());
    await download.saveAs(file);
    const listing = execFileSync("tar", ["-tzvf", file]).toString();
    fs.writeFileSync(path.join(HERE, "manual-workspace-listing.txt"), `$ tar -tzvf ${path.basename(file)}\n${listing}`);
    const names = listing.split("\n").map((l) => l.trim().split(/\s+/).pop()).filter(Boolean);
    check("OpenTofu workspace archive downloaded", names.length > 0, { file: path.basename(file), names });
    check("archive has main.tf.json, providers.tf.json, README.md", ["main.tf.json", "providers.tf.json", "README.md"].every((n) => names.some((x) => x.endsWith(n))));
    await shot(page, "06c-manual-downloaded");
  });
  if (!fs.readdirSync(DL).length) {
    // capture the refusal text, if any, for the report
    const err = await textOf(page.locator("[role=alert], [data-tone=err]"));
    if (err) note("manual download refusal: " + err.slice(0, 500));
  }
  await attempt("fully managed", async () => {
    const dialog = await choose("fully_managed");
    await shot(page, "06d-fully-managed-review");
    await confirmMode(dialog, "fully_managed");
    const req = await textOf(page.getByRole("list", { name: "What is needed for the managed platform" }).or(page.locator("[data-next]")));
    check("fully managed explains its requirements", req.length > 0, req.slice(0, 400));
    await shot(page, "06e-fully-managed-panel", { full: true });
  });
  await attempt("zenith managed", async () => {
    const dialog = await choose("zenith_managed");
    await shot(page, "06f-zenith-managed-review");
    await confirmMode(dialog, "zenith_managed");
    const gaps = await textOf(page.getByRole("list", { name: "Missing from execution readiness" }).or(page.locator("[data-next]")));
    check("Zenith-managed shows readiness gaps", /not ready|failing|Temporal|OIDC|missing|No AWS connection/i.test(gaps), gaps.slice(0, 400));
    await shot(page, "06g-zenith-managed-panel", { full: true });
  });
}

/* 6b. (setup for step 8, main AAL2 session) an AWS preview connection + a production-class environment on it */
async function step6b(page) {
  begin("6b", "Setup for step 8 (AAL2): AWS preview connection + production environment");
  await attempt("create", async () => {
    const conn = await act(page, "connection.create", { provider: "aws", label: "aws-prod", region: "eu-west-1" });
    let connectionId; try { const j = JSON.parse(conn.body); connectionId = j.result && j.result.data && (j.result.data.connectionId || j.result.data.id); } catch {}
    check("connection.create aws (AAL2) ok", conn.status === 200 && !!connectionId, connectionId || { status: conn.status, body: conn.body.slice(0, 400) });
    const env = await act(page, "env.create", { projectId: state.projectId, name: "production", class: "production", connectionId }, { projectId: state.projectId });
    let envId; try { envId = JSON.parse(env.body).result.data.environmentId; } catch {}
    check("env.create production on the AWS connection (AAL2) ok", env.status === 200 && !!envId, envId || { status: env.status, body: env.body.slice(0, 400) });
    state.prodEnvId = envId;
  });
}

/* 7. sandbox deploy at AAL1 (fresh sign-in, TOTP challenge NOT completed) -> success -> cost labelled simulated */
async function step7(p2) {
  begin("7", "Sandbox deploy without MFA step-up (fresh AAL1 session), cost shown and labelled simulated");
  note("Second browser context in the same browser: the same user signs in with email+password only; the TOTP challenge is never completed, so the session is AAL1.");
  await attempt("sign in at AAL1", async () => {
    await goto(p2, "/login");
    await p2.getByLabel("Email").fill(EMAIL);
    await p2.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await p2.locator("button[type=submit]").click();
    await p2.waitForURL((u) => !/\/login/.test(u.pathname), { timeout: 30_000 });
    await p2.waitForLoadState("networkidle").catch(() => {});
    const aal = await p2.evaluate(() => {
      const raw = document.cookie.split("; ").filter((c) => /^sb-.*-auth-token/.test(c)).sort().map((c) => c.split("=").slice(1).join("=")).join("");
      try {
        let v = decodeURIComponent(raw); if (v.startsWith("base64-")) v = atob(v.slice(7).replace(/-/g, "+").replace(/_/g, "/"));
        const at = JSON.parse(v).access_token; return JSON.parse(atob(at.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal;
      } catch (e) { return "unknown: " + String(e).slice(0, 80); }
    });
    check("session is AAL1 (access-token aal claim)", aal === "aal1", aal);
    state.aal = aal;
    await shot(p2, "07a-signed-in-aal1");
  });
  await attempt("project header cost", async () => {
    await goto(p2, `/p/${state.slug}?env=${encodeURIComponent(state.envId)}`);
    const sim = await visible(p2.getByText(/Simulated/i));
    check("project header shows cost labelled simulated", sim);
    await shot(p2, "07b-project-header-cost");
  });
  await attempt("review + deploy", async () => {
    await p2.getByRole("button", { name: /pending changes?.*Review|Review pending changes/ }).first().click();
    const deploy = p2.getByRole("button", { name: /^(Deploy to |Rehearse in )/ }).first();
    await deploy.waitFor({ timeout: 60_000 });
    state.deployLabel = await deploy.innerText();
    const review = await textOf(p2.getByRole("region", { name: "Changes and deployment" }).or(p2.locator("body")));
    check("review shows cost (now -> after, /mo) labelled simulated", /\$[\d,.]+/.test(review) && /simulated/i.test(review), (review.match(/[^.]*\$[\d,.]+[^.]*/) || [""])[0].slice(0, 200));
    await shot(p2, "07c-review-cost");
    const r = await waitResp(p2, "/api/actions", () => deploy.click(), "POST", 120_000).catch((e) => ({ status: 0, body: String(e) }));
    check(`deploy.apply at AAL1 accepted (${state.deployLabel})`, r.status >= 200 && r.status < 300, { status: r.status, body: r.body.slice(0, 300) });
    await p2.waitForTimeout(1500);
    await shot(p2, "07d-deploy-streaming");
    await p2.getByText(/Simulation complete|Deployment complete/).first().waitFor({ timeout: 240_000 });
    const panel = p2.locator("section, div").filter({ has: p2.getByText(/Simulation complete|Deployment complete/) }).filter({ hasText: /Estimated running cost/ }).last();
    const priced = await panel.getByText(/\$[\d,.]+\s*\/mo/).first().waitFor({ timeout: 45_000 }).then(() => true).catch(() => false);
    const succ = await textOf(panel);
    check("success panel shows the deployed cost (not stuck on 'pricing this revision…')", priced, succ.slice(0, 400));
    await shot(p2, "07e-deploy-success");
  });
  await attempt("pending count after deploy", async () => {
    await goto(p2, `/p/${state.slug}?env=${encodeURIComponent(state.envId)}`);
    const head = await textOf(p2.locator("header").first());
    check("header after reload: no pending changes left", !/\d+ pending/.test(head), head.slice(0, 200));
  });
  await attempt("running cost view", async () => {
    await goto(p2, `/p/${state.slug}/observe?env=${encodeURIComponent(state.envId || "")}#running-cost`);
    const rc = p2.getByText(/Estimated running cost/).first();
    await rc.waitFor({ timeout: 30_000 }); await rc.scrollIntoViewIfNeeded();
    const text = await textOf(p2.locator("body"));
    check("running cost shown with no-billing disclaimer and simulated label", /no billing integration/i.test(text) && /simulated/i.test(text));
    await shot(p2, "07f-running-cost");
  });
}

/* 8. production-tier / trust action at AAL1 -> MFA step-up refusal */
async function step8(p2) {
  begin("8", "Production-tier action asks for MFA (AAL1 session)");
  await attempt("invite at AAL1", async () => {
    await goto(p2, "/workspace");
    await p2.getByLabel("Email address").fill(`invitee-${RUN}@example.test`);
    const r = await waitResp(p2, "/api/workspace/invit", () => p2.getByRole("button", { name: "Create invitation" }).click(), "POST", 60_000);
    check("invite refused at AAL1 with step-up (403 mfa)", r.status === 403 && /mfa|authenticator|step/i.test(r.body), { status: r.status, body: r.body.slice(0, 300) });
    await p2.waitForTimeout(1000);
    const prompt = await textOf(p2.getByText(/authenticator|Verify|MFA/i));
    check("step-up prompt shown in UI", prompt.length > 0, prompt.slice(0, 200));
    await shot(p2, "08a-invite-needs-mfa");
  });
  await attempt("production deploy at AAL1", async () => {
    if (!state.prodEnvId) throw new Error("no production environment from step 6b");
    await goto(p2, `/p/${state.slug}?env=${encodeURIComponent(state.prodEnvId)}`);
    const r = await act(p2, "deploy.apply", { projectId: state.projectId, environmentId: state.prodEnvId }, { projectId: state.projectId, environmentId: state.prodEnvId });
    check("deploy.apply to the production environment at AAL1 -> 403 step-up", r.status === 403 && /authenticator|mfa|step/i.test(r.body), r);
    // and through the UI: open the review for production and press Deploy
    const review = p2.getByRole("button", { name: /pending changes?.*Review|Review pending changes/ }).first();
    if (await review.count()) {
      await review.click();
      const deploy = p2.getByRole("button", { name: /^(Deploy to|Request approval for) production/ }).first();
      await deploy.waitFor({ timeout: 30_000 });
      note("production review primary button: " + await deploy.innerText());
      await shot(p2, "08b-production-review");
      if (await deploy.isEnabled()) {
        const ui = await waitResp(p2, "/api/actions", () => deploy.click(), "POST", 60_000).catch((e) => ({ status: 0, body: String(e) }));
        await p2.waitForTimeout(1500);
        const shown = await textOf(p2.getByText(/Verify your authenticator/i));
        check("UI production action at AAL1 refused with step-up and the prompt is shown", ui.status === 403 && shown.length > 0, { status: ui.status, body: ui.body.slice(0, 200), shown: shown.slice(0, 160) });
        await shot(p2, "08c-production-deploy-needs-mfa");
      } else {
        const refusal = await textOf(p2.getByText("This deploy would be refused").locator(".."));
        note(`UI: "${await deploy.innerText()}" is disabled for production on an AWS *preview* connection (the review already says the deploy would be refused: ${refusal.slice(0, 220)}). The step-up evidence for production is the action-route 403 above; the review screen shows no MFA hint (known open item, changes-review.tsx).`);
      }
    } else note("no review button for the production environment on the project page");
  });
  await attempt("challenge page", async () => {
    await goto(p2, "/account/mfa/challenge?next=%2Fworkspace");
    await shot(p2, "08d-mfa-challenge-prompt");
    check("MFA challenge page reachable", await visible(p2.getByText(/authenticator|code/i)));
  });
}
