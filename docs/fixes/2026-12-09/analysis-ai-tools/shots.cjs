/* eslint-disable @typescript-eslint/no-require-imports -- standalone local E2E/evidence harness (CommonJS), not application code */
// Screenshot driver for the improved Source page. Server must run with gh-fixture-double.cjs preloaded.
// Browser-level: every request to a real GitHub host is aborted. Error-message shots for codes the
// server does not emit yet (owned by fix/github-connect) fulfil the inspect call with a stubbed body
// and are labelled "stubbed" in their filename.
const { chromium } = require("playwright");
const OUT = process.env.OUT;
const BASE = process.env.BASE || "http://localhost:3400";
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
(async () => {
  const b = await chromium.launch(process.env.PW_EXEC ? { executablePath: process.env.PW_EXEC } : {});
  const ctx = await b.newContext({ viewport: { width: 1280, height: Number(process.env.VH || 1000) }, deviceScaleFactor: 2 });
  await ctx.route(/https?:\/\/([a-z0-9-]+\.)?(github\.com|githubusercontent\.com)\//, (r) => r.abort());
  const page = await ctx.newPage();
  const open = async () => { await page.goto(`${BASE}/platform/source`, { waitUntil: "networkidle" }); };
  const inspect = async (repo) => {
    await page.getByLabel(/Public repository/).first().fill(repo);
    const resp = page.waitForResponse((r) => r.url().includes("/github/inspect"), { timeout: 90000 });
    await page.getByRole("button", { name: /^Inspect/ }).first().click();
    const r = await resp; await page.waitForTimeout(700); return r.status();
  };
  await open(); await shot(page, "00-empty-state");
  let n = 1;
  for (const [slug, repo] of JSON.parse(process.env.REPOS)) {
    await open(); console.log(slug, await inspect(repo));
    await shot(page, `${String(n++).padStart(2, "0")}-${slug}`);
    if (slug === "multi-app") {
      const pick = page.getByRole("button", { name: /Plan this app/ }).first();
      const resp = page.waitForResponse((r) => r.url().includes("/github/inspect"), { timeout: 90000 });
      await pick.click(); console.log("picked", (await resp).status()); await page.waitForTimeout(700);
      await shot(page, `${String(n++).padStart(2, "0")}-${slug}-app-chosen`);
    }
    if (slug === "single-app") {
      const review = page.getByRole("button", { name: /Review changes/ }).first();
      if (await review.count()) { await review.click(); await page.waitForTimeout(1500); await shot(page, `${String(n++).padStart(2, "0")}-${slug}-apply-review`);
        const confirm = page.getByRole("button", { name: /^(Create project|Replace working copy|Apply)/ }).last();
        if (await confirm.isEnabled()) { await confirm.click(); await page.waitForTimeout(1500); await shot(page, `${String(n++).padStart(2, "0")}-${slug}-applied`); } }
    }
  }
  // Real server answer for an unknown repository (today a 503 until fix/github-connect adds codes).
  await open(); console.log("missing (real)", await inspect("octocat/does-not-exist-zz"));
  await shot(page, `${String(n++).padStart(2, "0")}-error-missing-repo-real-server`);
  // Loading state: hold the inspect request briefly.
  await open();
  await page.route("**/api/platform/v1/github/inspect**", async (r) => { await new Promise((s) => setTimeout(s, 4000)); await r.continue(); });
  await page.getByLabel(/Public repository/).first().fill(JSON.parse(process.env.REPOS)[0][1]);
  await page.getByRole("button", { name: /^Inspect/ }).first().click(); await page.waitForTimeout(800);
  await shot(page, `${String(n++).padStart(2, "0")}-loading`); await page.waitForTimeout(5000); await page.unroute("**/api/platform/v1/github/inspect**");
  for (const [name, status, code, message] of [
    ["missing-repo", 404, "repo_not_found", "Repository not found."],
    ["mfa-required", 403, "mfa_required", "Verify MFA before continuing."],
    ["service-unavailable", 503, "github_unavailable", "GitHub could not be reached."],
  ]) {
    await open();
    await page.route("**/api/platform/v1/github/inspect**", (r) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error: { code, message } }) }));
    await inspect("octocat/example");
    await shot(page, `${String(n++).padStart(2, "0")}-error-${name}-stubbed`);
    await page.unroute("**/api/platform/v1/github/inspect**");
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
