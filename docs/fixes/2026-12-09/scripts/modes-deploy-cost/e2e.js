/* eslint-disable @typescript-eslint/no-require-imports -- standalone local E2E/evidence harness (CommonJS), not application code */
/**
 * Browser E2E for the decision-to-deploy journey on a local production build
 * (demo mode, sandbox, no real cloud, no money):
 *   project → placement compare → choose provider + mode → review plan with
 *   cost → sandbox deploy → status stream → success → cost views → manual-mode
 *   download (archive saved for inspection).
 * Usage: BASE=http://localhost:3400 node docs/fixes/2026-12-09/scripts/modes-deploy-cost/e2e.js
 * Screenshots land in docs/fixes/2026-12-09/shots/modes-deploy-cost/.
 */
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");

const BASE = process.env.BASE || "http://localhost:3400";
const OUT = path.resolve(__dirname, "../../shots/modes-deploy-cost");
const DL = process.env.DOWNLOAD_DIR || require("node:os").tmpdir();
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(DL, { recursive: true });

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function context(browser, mobile) {
  const ctx = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true }
    : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true });
  // Never reach real GitHub (or any other outside host) from the test.
  await ctx.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (r) => r.abort());
  return ctx;
}

const shot = async (page, name, full = false) => {
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: full });
  log("shot", name);
};

async function desktop(browser) {
  const ctx = await context(browser, false);
  const page = await ctx.newPage();
  const P = "d";

  // 1. Project: env header shows mode badge + catalog cost with simulated chip.
  await page.goto(`${BASE}/p/atlas`, { waitUntil: "load" });
  await shot(page, `${P}01-project-header`);

  // 2. Placement compare (unconnected clouds included: no real accounts here).
  await page.goto(`${BASE}/platform/placement`, { waitUntil: "load" });
  await page.getByLabel("User region").selectOption("europe");
  await page.getByText("Also explore unconnected clouds").click();
  await page.getByRole("button", { name: "Compare placement" }).click();
  await page.getByText(/Use this cloud: AWS eu-west-1/).first().waitFor({ timeout: 60000 });
  await shot(page, `${P}02-placement-compare`, true);

  // 2b. VM price API (PR #67): fresh install has no published catalog → graceful state.
  const vm = page.getByRole("button", { name: "Compare VM prices" });
  if (await vm.count()) {
    await vm.click();
    await page.waitForTimeout(2500);
    await page.getByText("VM prices across clouds").scrollIntoViewIfNeeded();
    await shot(page, `${P}03-vm-prices-catalog-unpublished`);
  }

  // 3. Choose provider and mode for staging.
  await page.getByLabel("Target environment").selectOption({ label: "staging" }).catch(() => undefined);
  await page.getByRole("radio", { name: /Zenith-managed \(your cloud\)/ }).first().check();
  await page.getByRole("button", { name: /Use this cloud: AWS eu-west-1/ }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  await dialog.getByText(/planned and priced for AWS eu-west-1/).waitFor({ timeout: 30000 });
  await shot(page, `${P}04-set-target-review`);
  await dialog.getByRole("button", { name: "Use this cloud" }).click();
  await page.getByText("Review the deploy plan").waitFor({ timeout: 30000 });
  await shot(page, `${P}05-target-set`);

  // 4. Deploys page: mode panel with readiness gaps; env header badge.
  await page.goto(`${BASE}/p/atlas/deploys`, { waitUntil: "load" });
  await shot(page, `${P}06-deploys-mode-panel`, true);

  // 5. Review the plan with cost per resource and total, then sandbox deploy.
  await page.goto(`${BASE}/p/atlas`, { waitUntil: "load" });
  await page.getByRole("button", { name: /pending changes?.*Review/ }).first().click();
  const deploy = page.getByRole("button", { name: /^Deploy to staging$/ });
  await deploy.waitFor({ timeout: 30000 });
  await shot(page, `${P}07-review-plan-cost`);
  const region = page.getByRole("region", { name: "Changes and deployment" });
  if (await region.count()) await region.screenshot({ path: path.join(OUT, `${P}07b-review-panel.png`) });
  await deploy.click();
  await page.waitForTimeout(1500);
  await shot(page, `${P}08-deploy-streaming`);
  await page.getByText(/Deployment complete|Succeeded|is live/i).first().waitFor({ timeout: 180000 });
  await shot(page, `${P}09-deploy-success`);

  // 6. Status stream on the deployment detail.
  await page.goto(`${BASE}/p/atlas/deploys`, { waitUntil: "load" });
  await shot(page, `${P}10-deploys-after`, true);

  // 7. Post-deploy estimated running cost.
  await page.goto(`${BASE}/p/atlas/observe?env=env-staging#running-cost`, { waitUntil: "load" });
  await page.getByText(/no billing integration/).first().scrollIntoViewIfNeeded().catch(() => undefined);
  await shot(page, `${P}11-running-cost`);
  await shot(page, `${P}11b-observe-full`, true);

  // 8. Manual mode: choose it, then download the real OpenTofu workspace.
  await page.goto(`${BASE}/p/atlas/deploys`, { waitUntil: "load" });
  await page.getByText("Change mode", { exact: true }).first().click();
  await page.getByRole("radio", { name: /^Manual/ }).first().click();
  const mdialog = page.getByRole("dialog");
  await mdialog.waitFor();
  await shot(page, `${P}12-manual-mode-review`);
  await mdialog.getByRole("button").filter({ hasText: /Run|Confirm|Choose|Use|Set/ }).last().click();
  await page.waitForTimeout(1500);
  await page.reload({ waitUntil: "load" });
  const dlButton = page.getByRole("button", { name: /Download OpenTofu workspace/ }).first();
  await dlButton.scrollIntoViewIfNeeded();
  await shot(page, `${P}13-manual-mode-panel`);
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), dlButton.click()]);
  const file = path.join(DL, download.suggestedFilename());
  await download.saveAs(file);
  log("downloaded", file);
  await shot(page, `${P}14-manual-downloaded`);
  await ctx.close();
}

async function mobile(browser) {
  const ctx = await context(browser, true);
  const page = await ctx.newPage();
  const P = "m";
  await page.goto(`${BASE}/p/atlas`, { waitUntil: "load" });
  await shot(page, `${P}01-project`);
  await page.goto(`${BASE}/platform/placement`, { waitUntil: "load" });
  await page.getByLabel("User region").selectOption("europe");
  await page.getByText("Also explore unconnected clouds").click();
  await page.getByRole("button", { name: "Compare placement" }).click();
  await page.getByText(/Use this cloud: AWS eu-west-1/).first().waitFor({ timeout: 60000 });
  await shot(page, `${P}02-placement`, true);
  await page.goto(`${BASE}/p/atlas/deploys`, { waitUntil: "load" });
  await shot(page, `${P}03-deploys-mode`, true);
  await page.goto(`${BASE}/p/atlas/observe?env=env-staging#running-cost`, { waitUntil: "load" });
  await shot(page, `${P}04-running-cost`, true);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  log("mobile horizontal overflow px:", overflow);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  try {
    if (!process.env.ONLY || process.env.ONLY === "desktop") await desktop(browser);
    if (!process.env.ONLY || process.env.ONLY === "mobile") await mobile(browser);
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
