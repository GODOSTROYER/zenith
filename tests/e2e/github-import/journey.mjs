#!/usr/bin/env node
/**
 * Browser journey: connect a repository, choose an app of a monorepo, review, confirm, lose access.
 *
 *   node tests/e2e/github-import/journey.mjs [output folder]
 *
 * Starts its own development server (PORT, default 3410) with a throwaway ZENITH_DATA and stops it at the end.
 * GitHub is mocked in the server and in the browser, and a small local identity provider signs one person in with a
 * verified authenticator, because connecting GitHub needs that. This proves the product's own behaviour, not GitHub's.
 */
import { spawn, spawnSync } from "node:child_process";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const PORT = Number(process.env.PORT ?? 3410), ORIGIN = `http://localhost:${PORT}`;
const data = await mkdtemp(path.join(os.tmpdir(), "zenith-import-journey-"));
const out = path.resolve(process.argv[2] ?? path.join(data, "shots"));
const file = name => path.join(data, name);
await mkdir(out, { recursive: true });
await writeFile(file("app.pem"), generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs1", format: "pem" }), { mode: 0o600 });
await writeFile(file("oauth"), "synthetic-client-secret", { mode: 0o600 });
await writeFile(file("scenario.json"), "{}");
await build({ entryPoints: ["tests/e2e/github-import/mock-github.ts"], bundle: true, platform: "node", format: "esm", outfile: file("mock-github.mjs"), logLevel: "error" });

/** The identity provider: one confirmed account whose signed session passed two-factor sign-in. */
const IDP = `http://localhost:${PORT + 1}`, person = randomUUID(), keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const stamp = new Date().toISOString(), seconds = Math.floor(Date.now() / 1000);
const user = { id: person, aud: "authenticated", role: "authenticated", email: "alex@example.test", email_confirmed_at: stamp, created_at: stamp, updated_at: stamp, app_metadata: { provider: "email" }, user_metadata: { full_name: "Alex Doe" }, identities: [],
  factors: [{ id: randomUUID(), factor_type: "totp", status: "verified", created_at: stamp, updated_at: stamp }] };
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const unsigned = `${encode({ alg: "ES256", typ: "JWT", kid: "journey" })}.${encode({ iss: `${IDP}/auth/v1`, sub: person, aud: "authenticated", role: "authenticated", email: user.email, session_id: randomUUID(), aal: "aal2", amr: [{ method: "totp", timestamp: seconds }, { method: "password", timestamp: seconds }], iat: seconds, exp: seconds + 7200 })}`;
const accessToken = `${unsigned}.${sign("sha256", Buffer.from(unsigned), { key: keys.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
const session = `base64-${encode({ access_token: accessToken, token_type: "bearer", expires_in: 7200, expires_at: seconds + 7200, refresh_token: "synthetic-refresh", user })}`;
const identity = createServer((req, res) => {
  const answer = (status, body) => { res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": ORIGIN, "access-control-allow-headers": "*", "access-control-allow-methods": "*" }); res.end(JSON.stringify(body)); };
  if (req.method === "OPTIONS") return answer(200, {});
  if (req.url === "/auth/v1/.well-known/jwks.json") return answer(200, { keys: [{ ...keys.publicKey.export({ format: "jwk" }), kid: "journey", alg: "ES256", use: "sig", key_ops: ["verify"] }] });
  if (req.url === "/auth/v1/user" && req.headers.authorization === `Bearer ${accessToken}`) return answer(200, user);
  return answer(req.url === "/auth/v1/user" ? 401 : 404, { message: "Not available in this journey." });
});
await new Promise((resolve, reject) => { identity.once("error", reject); identity.listen(PORT + 1, "localhost", resolve); });

const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: IDP, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "synthetic-publishable-key", ZENITH_DATA: file("store"), ZENITH_PLATFORM_ORIGIN: ORIGIN, NEXT_TELEMETRY_DISABLED: "1", MOCK_GITHUB_SCENARIO: file("scenario.json"), MOCK_GITHUB_READY: file("mock-ready"),
  ZENITH_GITHUB_APP_ID: "42", ZENITH_GITHUB_APP_PRIVATE_KEY_FILE: file("app.pem"), ZENITH_GITHUB_APP_CLIENT_ID: "Iv1.synthetic", ZENITH_GITHUB_APP_CLIENT_SECRET_FILE: file("oauth"),
  NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${file("mock-github.mjs")}`.trim() };
delete env.ZENITH_DEMO_MODE;
// No AI provider: importing has to work without one.
for (const key of Object.keys(env)) if (/ANTHROPIC|OPENAI|GEMINI|_AI_/.test(key)) delete env[key];
// A workspace to work in: the store starts empty.
const seeded = spawnSync(process.execPath, ["--import", "tsx", "tests/e2e/github-import/seed.ts"], { env: { ...env, JOURNEY_PERSON: person, NODE_OPTIONS: process.env.NODE_OPTIONS ?? "" }, encoding: "utf8" });
if (seeded.status !== 0) throw new Error(`The local store could not be seeded.\n${seeded.stderr}`);
const server = spawn(process.execPath, [next, "dev", "--turbopack", "-p", String(PORT)], { env, stdio: ["ignore", "pipe", "pipe"], detached: true });
let log = "";
for (const stream of [server.stdout, server.stderr]) stream.on("data", chunk => { log = (log + chunk).slice(-60_000).replaceAll(accessToken, "[token]"); });

const views = [["1440-light", 1440, 900, "light"], ["1440-dark", 1440, 900, "dark"], ["390-light", 390, 844, "light"], ["390-dark", 390, 844, "dark"]];
const problems = [];
let browser;
try {
  for (let i = 0; ; i++) {
    if (server.exitCode !== null) throw new Error("The development server stopped.");
    try { if ((await fetch(`${ORIGIN}/login`, { signal: AbortSignal.timeout(90_000) })).ok) break; } catch { /* starting */ }
    if (i > 120) throw new Error("The development server did not answer.");
    await new Promise(r => setTimeout(r, 1000));
  }
  const executablePath = [process.env.CHROMIUM_PATH, "/opt/pw-browsers/chromium"].find(p => p && existsSync(p));
  assert(existsSync(file("mock-ready")), "The mocked GitHub is not loaded in the server");
  // The browser can reach this machine only: a request the journey forgot to mock fails instead of leaving.
  browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), args: ["--no-sandbox", "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: "sb-localhost-auth-token", value: session, url: ORIGIN, sameSite: "Lax" }]);
  context.setDefaultTimeout(30_000);
  const page = await context.newPage();
  page.on("pageerror", error => problems.push(`page error: ${error.message}`));
  // GitHub's own pages: the person approves, and GitHub sends them back with the state Zenith issued.
  let approve = "install";
  // A route handler never sees a request that follows a redirect, so each hop becomes a page that navigates by itself.
  const hop = (route, url, headers = {}) => route.fulfill({ status: 200, contentType: "text/html", headers, body: `<meta http-equiv="refresh" content="0;url=${url.replaceAll("&", "&amp;")}">` });
  await context.route("https://github.com/**", route => {
    const url = new URL(route.request().url()), state = url.searchParams.get("state");
    const back = url.pathname === "/login/oauth/authorize" ? `code=synthetic_code&state=${state}` : approve === "request" ? `setup_action=request&state=${state}` : `installation_id=7&setup_action=install&state=${state}`;
    return hop(route, `${ORIGIN}/api/platform/v1/github/callback?${back}`);
  });
  await context.route(url => url.origin === ORIGIN && url.pathname === "/api/platform/v1/github/callback", async route => {
    const response = await route.fetch({ maxRedirects: 0 }), { location, "set-cookie": cookie } = response.headers();
    return location ? hop(route, new URL(location, ORIGIN).href, cookie ? { "set-cookie": cookie } : {}) : route.fulfill({ response });
  });
  /** One screenshot per width and theme, and no sideways scrolling at any of them. */
  const shoot = async name => {
    for (const [label, width, height, scheme] of views) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, scheme);
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(250);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wide > 1) problems.push(`${name} at ${label} scrolls sideways by ${wide}px`);
      await page.screenshot({ path: path.join(out, `${name}-${label}.png`), fullPage: true });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const see = async (text, scope = page) => { await scope.getByText(text, { exact: false }).first().waitFor(); };
  const pick = async (label, option) => {
    await page.locator(`button[role="combobox"]:enabled`).and(page.getByRole("combobox", { name: label, exact: true })).click();
    await page.getByRole("option", { name: option }).click();
  };

  // A project to import into, made through the product.
  await page.goto(`${ORIGIN}/projects/new?source=github`);
  await page.getByRole("textbox").first().fill("Shop");
  await page.getByRole("button", { name: /Create project/ }).click();
  await page.waitForURL(/\/p\/[^/]+\/setup\/github/);
  const slug = /\/p\/([^/]+)/.exec(page.url())[1], setup = `${ORIGIN}/p/${slug}/setup/github`;

  // An organization owner still has to approve.
  approve = "request";
  await page.getByRole("button", { name: "Authorize GitHub" }).click();
  await see("Waiting for your organization");
  await page.goto(setup);
  await see("Waiting for your organization to approve GitHub access");
  await shoot("01-waiting-for-approval");
  await page.goto(`${ORIGIN}/platform/source`);
  await see("Waiting for your organization"); await shoot("01b-source-waiting-for-approval");
  await page.goto(setup);

  // Approved: connect every fixture repository through the Source page.
  approve = "install";
  await page.getByRole("button", { name: "Continue after approval" }).click();
  await page.waitForURL(/platform\/source\?discovery=/);
  for (const [i, repo] of ["shop", "plain", "legacy", "blank"].entries()) {
    if (i > 0) { await page.goto(`${ORIGIN}/platform/source`); await page.getByRole("button", { name: /^Connect GitHub|^Connect a repository|^Connect/ }).first().click(); await page.waitForURL(/discovery=/); }
    await page.getByRole("button", { name: `Connect acme/${repo}` }).click();
    await page.waitForURL(url => url.pathname === "/platform/source" && !url.search.includes("discovery"));
    await see(`acme/${repo}`);
  }
  await page.goto(`${setup}?step=choose`);
  await page.getByRole("combobox", { name: "Repository", exact: true }).waitFor();
  const go = page.getByRole("button", { name: "Continue", exact: true });

  await pick("Repository", /acme\/blank/); await see("This repository is empty"); assert(await go.isDisabled()); await shoot("02-empty-repository");
  await pick("Repository", /acme\/plain/); await see("Needs a Dockerfile"); assert(await go.isDisabled()); await shoot("03-no-dockerfile");
  await pick("Repository", /acme\/legacy/); await see("This repository is archived on GitHub"); await shoot("04-archived");
  await pick("Repository", /acme\/shop/); await see("2 apps found"); assert(await go.isDisabled());
  await pick("App folder", /apps\/api/); await see("What will be built"); await see("apps/api/Dockerfile");
  await pick("App folder", /apps\/web/);
  await see("What will be built"); await see("apps/web/Dockerfile:4"); await see("apps/web/server.js:5");
  assert.equal(await page.getByRole("textbox", { name: "Port", exact: true }).inputValue(), "8080");
  assert.equal(await page.getByRole("textbox", { name: "Health check path", exact: true }).inputValue(), "/healthz");
  await shoot("05-choose-app");
  await go.click();
  await page.waitForURL(/setup\/review/);
  const deploy = page.locator('[data-tour="deploy-service"]');
  await see("DATABASE_URL"); await see("Zenith is not sure about");
  assert(await deploy.isDisabled(), "Deploy must wait for the confirmation");
  await shoot("06-review-open-points");
  await page.getByRole("button", { name: /^I've read/ }).click();
  await see("Confirmed"); await page.waitForFunction(() => !document.querySelector('[data-tour="deploy-service"]')?.hasAttribute("disabled") || document.querySelector('input[autocomplete="off"]'));
  await shoot("07-review-confirmed");
  // The same review as an environment on AWS shows it: only the provider the page is told about changes, nothing is contacted.
  await page.route(url => url.pathname === "/api/bootstrap", async route => {
    const response = await route.fetch(), boot = await response.json();
    await route.fulfill({ response, json: { ...boot, connections: boot.connections.map(c => ({ ...c, provider: "aws" })) } });
  });
  await page.reload(); await see("Your app can reach the internet over HTTPS"); await shoot("07b-review-aws-network");
  await page.unrouteAll({ behavior: "wait" });

  // Importing the same repository again from another branch updates the service.
  await page.goto(`${setup}?step=choose`); await pick("Branch", /release/); await pick("App folder", /apps\/web/);
  await see("Moves web to this commit"); await shoot("08-import-again"); await go.click(); await page.waitForURL(/setup\/review/); await see("from release");
  const services = await page.evaluate(async () => { const boot = await (await fetch("/api/bootstrap")).json(); const p = boot.projects.find(x => x.name === "Shop"); return (await (await fetch(`/api/projects/${p.id}`)).json()).project.workingManifest.services.map(s => [s.name, s.source.ref, s.source.dockerfile, s.source.contextDir]); });
  assert.deepEqual(services, [["web", "a".repeat(40), "apps/web/Dockerfile", "apps/web"]]);

  // GitHub removes the repository; the webhook never arrives. The next check finds out.
  await writeFile(file("scenario.json"), JSON.stringify({ removed: [101] }));
  await page.goto(`${ORIGIN}/platform/source`);
  await page.getByRole("listitem").filter({ hasText: "acme/shop" }).getByRole("button", { name: "Verify access" }).click();
  await see("GitHub access to acme/shop is gone"); await see("Source already uploaded"); await shoot("08b-source-access-lost");
  await page.goto(`${ORIGIN}/p/${slug}/setup/review`);
  await see("Zenith lost access to this repository"); await see("Source already uploaded"); assert(await deploy.isDisabled());
  await shoot("09-access-lost");
  assert.deepEqual(problems, []);
  console.log(`Passed with a mocked GitHub. ${views.length} views per step in ${out}`);
} catch (error) {
  console.error(error); if (problems.length) console.error(problems.join("\n"));
  const page = browser?.contexts()[0]?.pages()[0];
  if (page) { console.error(page.url()); console.error((await page.locator("body").innerText().catch(() => "")).slice(0, 3000)); await page.screenshot({ path: path.join(out, "failure.png"), fullPage: true }).catch(() => undefined); }
  console.error(log.slice(-5000)); process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
  identity.close(); identity.closeAllConnections();
  try { process.kill(-server.pid, "SIGTERM"); } catch { /* stopped */ }
  await new Promise(resolve => { if (server.exitCode !== null) return resolve(); server.once("exit", resolve); setTimeout(() => { try { process.kill(-server.pid, "SIGKILL"); } catch { /* stopped */ } resolve(); }, 8000).unref(); });
  await rm(path.join(data, "store"), { recursive: true, force: true });
}
