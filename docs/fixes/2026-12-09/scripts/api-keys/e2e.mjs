/**
 * End-to-end: sign up → onboard → Account → API keys → create (copy-once) → curl the REST API (200) → admin
 * "All keys" inventory → revoke in the UI → curl again (401). Against `next start` on :3400 and a local Supabase
 * (`npx supabase start`; Mailpit on :54324). Outbound navigation to github.com is blocked.
 *
 *   PW_CHROMIUM=/opt/pw-browsers/chromium node docs/fixes/2026-12-09/scripts/api-keys/e2e.mjs <email> <password> <outDir for state/logs>
 */
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

// Resolve Playwright from the repo's node_modules (or the preinstalled global one).
const { chromium } = createRequire(import.meta.url)("playwright");
const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** RFC 6238 TOTP for the local authenticator enrolment (creating and revoking keys needs MFA step-up). */
function totp(secret, t = Date.now()) {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = "";
  for (const c of secret.replace(/=+$/, "").toUpperCase()) bits += a.indexOf(c).toString(2).padStart(5, "0");
  const key = []; for (let i = 0; i + 8 <= bits.length; i += 8) key.push(parseInt(bits.slice(i, i + 8), 2));
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = crypto.createHmac("sha1", Buffer.from(key)).update(counter).digest(); const o = h[19] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, "0");
}

const BASE = process.env.BASE || "http://localhost:3400";
const SHOTS = path.resolve(__dirname, "../../shots/api-keys");
const [email, password, outDir] = process.argv.slice(2);
const log = [];
const note = (line) => { console.log(line); log.push(line); };

async function mailLink(to) {
  for (let i = 0; i < 40; i++) {
    const r = await (await fetch("http://127.0.0.1:54324/api/v1/search?query=" + encodeURIComponent("to:" + to))).json();
    if (r.messages && r.messages.length) {
      const m = await (await fetch("http://127.0.0.1:54324/api/v1/message/" + r.messages[0].ID)).json();
      return (m.HTML || m.Text).match(/https?:\/\/[^"'\s<>]+/g).map((s) => s.replace(/&amp;/g, "&")).find((l) => /verify|token/.test(l));
    }
    await new Promise((res) => setTimeout(res, 1000));
  }
  throw new Error("no mail for " + to);
}

function curlFull(token) {
  try {
    return execFileSync("curl", ["-s", "-w", "\nHTTP %{http_code}", "-H", `Authorization: Bearer ${token}`, `${BASE}/api/platform/v1/operations`]).toString();
  } catch (e) { return String(e); }
}
const redact = (text, token) => text.split(token).join(token.slice(0, 20) + "…<secret redacted in log>");

(async () => {
  // The preinstalled browser; the project may pin a Playwright whose own download is absent.
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route(/^https?:\/\/([^/]*\.)?github\.com\//, (route) => route.abort());
  const page = await ctx.newPage();
  const shot = async (name) => page.screenshot({ path: path.join(SHOTS, name), fullPage: false });

  // 1. Sign up and confirm by email.
  await page.goto(BASE + "/signup"); await page.waitForLoadState("networkidle");
  await page.getByLabel("Name").fill("Alice Keys");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.locator("button[type=submit]").click();
  await page.waitForTimeout(2000);
  await page.goto(await mailLink(email)); await page.waitForLoadState("networkidle"); await page.waitForTimeout(1500);
  note("after confirm: " + page.url());

  // 2. Onboard a workspace.
  await page.goto(BASE + "/onboarding"); await page.waitForLoadState("networkidle");
  await page.getByLabel("Workspace name").fill("Keys Co");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.waitForTimeout(3000); await page.waitForLoadState("networkidle");
  note("after onboarding: " + page.url());

  // 2b. Enrol an authenticator: creating and revoking API keys is a privileged (AAL2) action.
  await page.goto(BASE + "/account/mfa/enrol"); await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Set up authenticator" }).click(); await page.waitForTimeout(2000);
  const setupKey = await page.locator("#mfa-setup-key").inputValue();
  await page.locator("#mfa-code").fill(totp(setupKey));
  await page.getByRole("button", { name: "Verify authenticator" }).click();
  await page.waitForTimeout(3000); await page.waitForLoadState("networkidle");
  note("after MFA enrol: " + page.url());

  // 2c. Loading and error states (the list request is held, then failed, by the browser; the server is untouched).
  const listUrl = /\/api\/platform\/v1\/api-keys(\?.*)?$/;
  const held = [];
  await page.route(listUrl, (route) => { held.push(route); });
  await page.goto(BASE + "/account#api-keys"); await page.waitForLoadState("domcontentloaded");
  await page.getByTestId("api-keys-card").waitFor({ timeout: 20000 });
  await page.waitForTimeout(800);
  await page.getByTestId("api-keys-card").screenshot({ path: path.join(SHOTS, "00a-account-api-keys-loading.png") });
  for (const route of held.splice(0)) await route.abort().catch(() => undefined);
  await page.unroute(listUrl);
  await page.route(listUrl, (route) => route.fulfill({ status: 503, contentType: "application/json",
    body: JSON.stringify({ error: { code: "platform_store_unavailable", message: "The platform control store is unavailable.", fix: "Try again shortly." } }) }));
  await page.reload(); await page.waitForLoadState("networkidle");
  await page.getByTestId("api-keys-error").waitFor({ timeout: 20000 });
  await page.getByTestId("api-keys-card").screenshot({ path: path.join(SHOTS, "00b-account-api-keys-error.png") });
  await page.unroute(listUrl);

  // 3. Account → API keys: empty state.
  await page.reload(); await page.waitForLoadState("networkidle");
  const card = page.getByTestId("api-keys-card");
  await card.scrollIntoViewIfNeeded();
  await page.getByTestId("api-keys-empty").waitFor({ timeout: 20000 });
  await card.screenshot({ path: path.join(SHOTS, "01-account-api-keys-empty.png") });

  // 4. Create: name, deploy scope, copy-once dialog.
  await page.getByTestId("api-key-create").first().click();
  await page.getByTestId("api-key-name").fill("ci-deployer");
  await page.getByTestId("api-key-scope-deploy").check();
  await shot("02-create-dialog.png");
  await page.getByTestId("api-key-submit").click();
  const secretEl = page.getByTestId("api-key-secret");
  await secretEl.waitFor({ timeout: 20000 });
  const token = (await secretEl.innerText()).trim();
  if (!/^zk_[A-Z2-7]{16}_[A-Za-z0-9_-]{43}$/.test(token)) throw new Error("unexpected token shape");
  note("created key " + token.slice(0, 19));
  await shot("03-copy-once-secret.png");
  await page.getByTestId("api-key-done").click();
  await page.waitForTimeout(1000);
  await card.screenshot({ path: path.join(SHOTS, "04-account-api-keys-list.png") });

  // The secret is not retrievable again from the list API.
  const list = await page.evaluate(async () => (await fetch("/api/platform/v1/api-keys")).text());
  note("list API contains secret: " + list.includes(token.slice(20)));

  // 5. curl the REST API with the key → 200.
  const before = curlFull(token);
  note("curl before revoke:\n" + redact(before, token).slice(-400));

  // 6. Admin inventory.
  await page.goto(BASE + "/workspace"); await page.waitForLoadState("networkidle");
  const inv = page.getByTestId("workspace-keys-card");
  await inv.waitFor({ timeout: 20000 }); await inv.scrollIntoViewIfNeeded();
  await page.getByTestId("workspace-key-row").first().waitFor({ timeout: 20000 });
  await inv.screenshot({ path: path.join(SHOTS, "05-workspace-all-keys.png") });

  // 7. Revoke from the account page.
  await page.goto(BASE + "/account#api-keys"); await page.waitForLoadState("networkidle");
  await page.getByTestId("api-key-row").first().waitFor({ timeout: 20000 });
  await page.getByTestId("api-key-revoke").first().click();
  await shot("06-revoke-confirm.png");
  await page.getByTestId("api-key-revoke-confirm").click();
  await page.locator('[data-testid="api-key-row"][data-status="revoked"]').first().waitFor({ timeout: 20000 });
  await card.screenshot({ path: path.join(SHOTS, "07-account-api-keys-revoked.png") });

  // 8. curl again → 401.
  const after = curlFull(token);
  note("curl after revoke:\n" + redact(after, token));
  const ok = /HTTP 200$/.test(before.trim()) && /HTTP 401$/.test(after.trim());
  note("RESULT " + (ok ? "PASS (200 → revoke → 401)" : "FAIL"));
  if (outDir) fs.writeFileSync(path.join(outDir, "e2e.log"), log.join("\n") + "\n");
  await browser.close();
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
