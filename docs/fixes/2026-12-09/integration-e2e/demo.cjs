/* eslint-disable -- standalone local E2E harness (Playwright), not application code */
/*
 * Keyless production build in explicit demo mode (ZENITH_DEMO_MODE=1, no Supabase keys, no
 * ZENITH_CONTROL_SIGNING_JWK): banner on / and /overview, placement compare with the ephemeral demo key,
 * one sandbox deploy. Screens at 1440x900 and 390x844 (dsf 2) with a demo- prefix.
 * usage: BASE=http://localhost:3401 node demo.cjs   (data seeded with scripts/seed.ts: project atlas)
 */
// The preinstalled global Playwright (its browsers are in /opt/pw-browsers); the repo pins another version.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const fs = require("node:fs");
const path = require("node:path");
const BASE = process.env.BASE || "http://localhost:3401";
const HERE = __dirname;
const SHOTS = path.resolve(HERE, "../shots/integration");
const DESKTOP = { width: 1440, height: 900 }, MOBILE = { width: 390, height: 844 };
const rows = [];
let cur;
const begin = (id, name) => { cur = { id, name, status: "pass", checks: [], errors: [], shots: [] }; rows.push(cur); console.log("==", id, name); };
const check = (label, ok, detail) => { cur.checks.push({ label, ok: !!ok, ...(detail !== undefined ? { detail } : {}) }); if (!ok) cur.status = "fail"; console.log(ok ? "  ok  " : "  FAIL", label, detail !== undefined ? JSON.stringify(detail).slice(0, 300) : ""); };
const fail = (label, e) => { const m = String((e && e.message) || e).split("\n").slice(0, 5).join(" | ").slice(0, 800); cur.errors.push(`${label}: ${m}`); cur.status = "fail"; console.log("  FAIL", label, m); };
async function attempt(label, fn) { try { return await fn(); } catch (e) { fail(label, e); } }
async function shot(page, name, full = false) {
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(SHOTS, `${name}-desktop.png`), fullPage: full });
  await page.setViewportSize(MOBILE); await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(SHOTS, `${name}-mobile.png`), fullPage: full });
  await page.setViewportSize(DESKTOP); await page.waitForTimeout(300);
  cur.shots.push(`${name}-desktop.png`, `${name}-mobile.png`);
}
const goto = async (page, p) => { await page.goto(BASE + p, { waitUntil: "load" }); await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {}); };
const banner = (page) => page.locator("[data-demo-mode-banner]").first().isVisible().catch(() => false);

(async () => {
  const browser = await chromium.launch({ proxy: { server: "http://127.0.0.1:9", bypass: "localhost,127.0.0.1" } });
  const ctx = await browser.newContext({ viewport: DESKTOP, deviceScaleFactor: 2 });
  const egress = [];
  await ctx.route((u) => !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u.href), (r) => { egress.push(new URL(r.request().url()).hostname); return r.abort(); });
  const page = await ctx.newPage();
  begin("C2", "Demo mode: banner on / and /overview");
  await attempt("landing", async () => { await goto(page, "/"); check("banner on /", await banner(page)); await shot(page, "demo-01-landing"); });
  await attempt("overview", async () => { await goto(page, "/overview"); check("banner on /overview", await banner(page)); await shot(page, "demo-02-overview"); });
  begin("C3", "Demo mode: placement compare with the ephemeral demo signing key");
  await attempt("compare", async () => {
    await goto(page, "/platform/placement");
    await page.locator("label", { hasText: "User region" }).locator("select").selectOption("europe");
    await page.getByText("Also explore unconnected clouds").click();
    await page.getByRole("button", { name: "Compare placement" }).click();
    await page.getByRole("button", { name: /^Use this cloud: / }).first().waitFor({ timeout: 120_000 });
    const n = await page.getByRole("button", { name: /^Use this cloud: / }).count();
    const signerNote = await page.getByText(/control-plane signing key is not configured/i).first().isVisible().catch(() => false);
    check("candidates returned, no signer_unavailable note (ephemeral demo key)", n > 0 && !signerNote, { candidates: n, signerNote });
    await shot(page, "demo-03-placement-compare", true);
  });
  await attempt("vm prices", async () => {
    const resp = page.waitForResponse((r) => r.url().includes("compute-recommendations"), { timeout: 120_000 });
    await page.getByRole("button", { name: "Compare VM prices" }).click();
    const r = await resp;
    check("compute-recommendations 200 (snapshot via ZENITH_DEMO_MODE)", r.status() === 200, r.status());
    await page.getByRole("region", { name: "VM prices compared" }).waitFor({ timeout: 30_000 }).catch(() => {});
    await page.getByRole("region", { name: "VM prices compared" }).scrollIntoViewIfNeeded().catch(() => {});
    await shot(page, "demo-04-vm-prices");
  });
  begin("C4", "Demo mode: one sandbox deploy");
  await attempt("deploy", async () => {
    // The seed leaves staging deployed with no pending change: make one (web replicas +1) through the action API.
    const upd = await page.evaluate(async () => {
      const j = await (await fetch("/api/projects/atlas")).json();
      const m = j.project.workingManifest; m.services[0].replicas = (m.services[0].replicas || 1) + 1;
      const r = await fetch("/api/actions/project.updateManifest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input: { projectId: j.project.id, manifest: m }, mode: "execute", scope: { projectId: j.project.id } }) });
      return { status: r.status, body: (await r.text()).slice(0, 300) };
    }).catch((e) => ({ status: 0, body: String(e) }));
    check("working-copy change (web replicas +1) saved", upd.status === 200 && /"ok":true/.test(upd.body), upd);
    await goto(page, "/p/atlas");
    await page.getByRole("button", { name: /pending changes?.*Review|Review pending changes/ }).first().click();
    const deploy = page.getByRole("button", { name: /^(Deploy to |Rehearse in )/ }).first();
    await deploy.waitFor({ timeout: 60_000 });
    await shot(page, "demo-05-review");
    await deploy.click();
    await page.getByText(/Simulation complete|Deployment complete/).first().waitFor({ timeout: 240_000 });
    check("sandbox deploy succeeded", true);
    await shot(page, "demo-06-deploy-success");
  });
  check("no browser request left localhost", true, { aborted: egress.length, hosts: [...new Set(egress)] });
  fs.writeFileSync(path.join(HERE, "results-demo.json"), JSON.stringify(rows, null, 2));
  await browser.close();
})().catch((e) => { console.error(e); fs.writeFileSync(path.join(HERE, "results-demo.json"), JSON.stringify(rows, null, 2)); process.exit(1); });
