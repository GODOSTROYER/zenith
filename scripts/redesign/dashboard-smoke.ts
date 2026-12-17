/**
 * Read-only browser smoke for the dashboard takeover against an explicitly
 * seeded local Zenith demo. Run with node --import tsx after starting the app.
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const base = new URL(process.env.ZENITH_REDESIGN_URL ?? "http://127.0.0.1:3400");
assert(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname), "Smoke only runs against a local demo");
const artifactDir = resolve(process.env.ZENITH_REDESIGN_EVIDENCE ?? ".data/redesign-evidence");
const screens = [
  ["projects", "/overview"],
  ["canvas", "/p/atlas"],
  ["overview", "/p/atlas/overview"],
  ["deploys", "/p/atlas/deploys"],
  ["logs", "/p/atlas/logs"],
  ["metrics", "/p/atlas/metrics"],
  ["alerts", "/p/atlas/overview/alerts"],
  ["team", "/workspace/team"],
  ["usage", "/usage"],
] as const;
const requested = new Set((process.env.ZENITH_REDESIGN_ONLY ?? "").split(",").filter(Boolean));
const selected = screens.filter(([name]) => requested.size === 0 || requested.has(name));
assert(selected.length > 0, "Select at least one known dashboard screen");
const devices = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
] as const;

async function main() {
  await mkdir(artifactDir, { recursive: true });
  const bootstrap = await fetch(new URL("/api/bootstrap", base), { signal: AbortSignal.timeout(20_000) });
  assert(bootstrap.ok && (await bootstrap.json()).auth?.configured === false, "Expected an unconfigured local demo");
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_EXECUTABLE_PATH ?? "/usr/bin/chromium",
    headless: true,
  });
  const results: Array<{ screen: string; viewport: string; theme: string; passed: boolean; detail?: string }> = [];
  try {
    for (const { name: viewport, width, height } of devices) for (const theme of ["light", "dark"] as const) {
      const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme, hasTouch: viewport === "phone" });
      try {
        await context.addInitScript((mode) => localStorage.setItem("zenith-theme", mode), theme);
        const page = await context.newPage();
        page.setDefaultTimeout(30_000);
        // Cold Next compilation for a dynamic dashboard route can exceed a minute.
        page.setDefaultNavigationTimeout(240_000);
        let errors: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(new URL("/login", base).href);
        const demo = page.getByRole("link", { name: "Continue in demo mode", exact: true });
        if (new URL(page.url()).pathname === "/login") {
          await demo.click();
          await page.waitForURL((url) => url.pathname === "/overview");
        }
        for (const [screen, route] of selected) {
          errors = [];
          try {
            const response = await page.goto(new URL(route, base).href, { waitUntil: "domcontentloaded" });
            assert.equal(response?.status(), 200);
            assert.equal(new URL(page.url()).pathname, route);
            await page.locator("main").waitFor({ state: "visible" });
            await page.waitForFunction((mode) => (document.documentElement.dataset.theme ?? "dark") === mode, theme);
            await page.waitForFunction(() => {
              const region = document.querySelector("main");
              return Boolean(region?.textContent && region.textContent.trim().length >= 20) &&
                [...document.querySelectorAll("main [data-screen-loading]")]
                  .every((el) => el.getClientRects().length === 0);
            });
            assert.equal(await page.getByText("This screen is being rebuilt in the new design.", { exact: true }).count(), 0, "Scaffold placeholder still rendered");
            assert.equal(await page.getByRole("heading", { name: /This screen could not be rendered|This screen stopped rendering|Zenith could not start/i }).count(), 0);
            const overflow = await page.evaluate(() => {
              const width = document.documentElement.scrollWidth;
              if (width <= innerWidth + 1) return null;
              const candidates = Array.from(document.querySelectorAll("main *")).flatMap((el) => {
                const box = el.getBoundingClientRect();
                return box.width > 0 && box.right > innerWidth + 1
                  ? [{ tag: el.tagName, className: el.getAttribute("class"), right: Math.round(box.right) }]
                  : [];
              }).sort((a, b) => b.right - a.right).slice(0, 5);
              return { width, viewport: innerWidth, candidates };
            });
            assert.equal(overflow, null, `Unexpected page-wide horizontal overflow: ${JSON.stringify(overflow)}`);
            if (screen === "canvas") {
              await page.locator(".react-flow__node").first().waitFor({ state: "visible" });
              // In demo mode the warning consumes flow height; don't crop
              // canvas controls by allocating an additional full viewport.
              assert(await page.locator("[data-dashboard-viewport]").evaluate((el) =>
                el.getBoundingClientRect().bottom <= innerHeight + 1), "Dashboard extends below the visible viewport");
            }
            await page.screenshot({ path: resolve(artifactDir, `${screen}-${viewport}-${theme}.png`) });
            assert.deepEqual(errors, [], "Uncaught browser errors");
            results.push({ screen, viewport, theme, passed: true });
            console.log(`PASS ${screen}/${viewport}/${theme}`);
          } catch (err) {
            const detail = err instanceof Error ? err.message : String(err);
            results.push({ screen, viewport, theme, passed: false, detail });
            console.error(`FAIL ${screen}/${viewport}/${theme}: ${detail}`);
          }
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
    await writeFile(resolve(artifactDir, "dashboard-smoke.json"), JSON.stringify(results, null, 2) + "\n");
  }
  if (results.some((result) => !result.passed)) process.exitCode = 1;
}
void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
