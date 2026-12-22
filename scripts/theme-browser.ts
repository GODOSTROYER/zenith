/** Production theme gate. Build first, then npm run test:themes.
 * For just the real open/closed landing states, run npm run test:themes -- --landing-only.
 * Uses the existing local demo and seed script in an isolated temporary store.
 * A missing browser or a failed check is a failure, never a skipped green gate.
 * Screenshots and JSON are retained for review; no deployment or auth is mocked.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";

const OUT = path.resolve(process.env.ZENITH_THEME_EVIDENCE ?? ".data-theme-evidence");
const THEMES = { light: "Light", dark: "Dark", amoled: "AMOLED Dark" } as const;
type Theme = keyof typeof THEMES;
// Resolved values of the product tokens in src/app/globals.css: --bg0 (page
// ground), --canvas (service graph), --bg2 (card, control and popover surface),
// --ink and --signal. The landing page paints its own ground (LANDING).
const GROUNDS = { light: "rgb(255, 255, 255)", dark: "rgb(26, 24, 22)", amoled: "rgb(0, 0, 0)" };
const COLORS = {
  light: { canvas: "rgb(250, 250, 250)", panel: "rgb(255, 255, 255)", ink: "rgb(26, 26, 26)", accent: "rgb(255, 94, 30)" },
  dark: { canvas: "rgb(20, 20, 20)", panel: "rgb(33, 31, 29)", ink: "rgb(250, 248, 246)", accent: "rgb(255, 94, 30)" },
  amoled: { canvas: "rgb(0, 0, 0)", panel: "rgb(15, 14, 13)", ink: "rgb(232, 230, 227)", accent: "rgb(255, 94, 30)" },
};
// The landing page is outside the product shell and keeps its own palette.
const LANDING = { ground: "rgb(8, 9, 13)", amoledPanel: "rgb(17, 19, 15)", amoledInk: "rgb(230, 230, 223)" };
const VIEWPORTS = { desktop: { width: 1440, height: 1000 }, mobile: { width: 390, height: 844 } };
const MISSING_ROUTE = "/__theme-verification-missing-page";
const ROUTES = ["/overview", "/p/atlas", "/p/atlas/source", "/p/atlas/observe", "/p/atlas/navigator",
  "/p/atlas/deploys", "/p/atlas/revisions", "/p/atlas/security", "/p/atlas/activity", "/p/atlas/settings",
  "/integrations", "/apps", "/apps/new", "/account", "/workspace", "/guide", "/invite",
  "/onboarding", "/login", "/signup", "/forgot-password", "/reset-password", "/", "/waitlist", "/privacy", "/terms", "/admin", MISSING_ROUTE];
const SHOTS = new Set(["/overview", "/p/atlas", "/p/atlas/source", "/p/atlas/observe", "/p/atlas/navigator",
  "/p/atlas/settings", "/integrations", "/invite", "/onboarding", "/login", "/", "/waitlist", "/privacy", "/admin", MISSING_ROUTE]);
const results: { name: string; ok: boolean; detail?: string; screenshot?: string }[] = [];
type BrowserLog = { page: string; level: string; text: string; url?: string; stack?: string; expected?: string };
const consoleLog: BrowserLog[] = [];
const errors = new WeakMap<Page, BrowserLog[]>();
let base = "";
const filename = (name: string) => name.replace(/[^a-z0-9_-]+/gi, "-");

function observe(page: Page) {
  errors.set(page, []);
  page.setDefaultTimeout(20_000);
  page.setDefaultNavigationTimeout(45_000);
  page.on("console", (msg) => {
    if (!["error", "warning"].includes(msg.type())) return;
    const entry = { page: page.url(), level: msg.type(), text: msg.text(), url: msg.location().url };
    consoleLog.push(entry);
    if (msg.type() === "error") errors.get(page)!.push(entry);
  });
  page.on("pageerror", (error) => {
    const entry = { page: page.url(), level: "pageerror", text: error.message, stack: error.stack };
    consoleLog.push(entry);
    errors.get(page)!.push(entry);
  });
}

const unexpected = (page: Page, start = 0) => (errors.get(page) ?? []).slice(start).filter((entry) => !entry.expected);

async function check(name: string, page: Page, run: () => Promise<void>, screenshot = false) {
  const start = errors.get(page)?.length ?? 0;
  let shot: string | undefined;
  try {
    await run();
    assert.deepEqual(unexpected(page, start), [], "Unexpected browser console or page error");
    if (screenshot) {
      shot = `${filename(name)}.png`;
      await page.screenshot({ path: path.join(OUT, shot), fullPage: false });
    }
    results.push({ name, ok: true, screenshot: shot });
    console.log(`PASS ${name}`);
  } catch (error) {
    shot = `${filename(name)}-failed.png`;
    await page.screenshot({ path: path.join(OUT, shot), fullPage: false }).catch(() => { shot = undefined; });
    const detail = error instanceof Error ? error.message : String(error);
    results.push({ name, ok: false, detail, screenshot: shot });
    console.error(`FAIL ${name}: ${detail.split("\n")[0]}`);
  }
}

/** Routes that now forward to another screen. /guide redirects from inside a streamed page
 * (it has a loading boundary, so the HTTP status is already 200), which means the browser
 * is still on /guide at DOMContentLoaded and only later lands on the destination. */
const REDIRECTS: Record<string, { path: string; search: RegExp }> = { "/guide": { path: "/overview", search: /(^|[?&])tour=workspace(&|$)/ } };

async function rendered(page: Page, route: string, options: { allowLoading?: boolean } = {}) {
  const errorStart = errors.get(page)!.length;
  const response = await page.goto(base + route, { waitUntil: "domcontentloaded" });
  assert.equal(response?.status(), route === MISSING_ROUTE ? 404 : 200, `${route} must return its expected HTTP status`);
  const redirect = REDIRECTS[route];
  if (redirect) {
    await page.waitForURL((url) => url.pathname === redirect.path);
    assert.match(new URL(page.url()).search, redirect.search, `${route} must forward to its documented destination`);
  } else assert.equal(new URL(page.url()).pathname, new URL(base + route).pathname, "Unexpected navigation or auth redirect");
  assert.match(await page.title(), /Zenith/);
  await page.waitForFunction((allowLoading) => (document.querySelector("main")?.textContent?.trim().length ?? 0) > 25 ||
    (allowLoading && !!document.querySelector("main [data-screen-loading]")), options.allowLoading ?? false);
  assert.equal(await page.locator(".zenith-boot, .zenith-route-loading").count(), 0, "Page loads must not mount a blocking logo splash");
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  if (!options.allowLoading) {
    // Route screenshots and assertions must inspect the loaded screen. The
    // intentionally delayed skeleton check opts in to its pending state.
    await page.waitForFunction(() => [...document.querySelectorAll("main [data-screen-loading]")]
      .every((element) => element.getClientRects().length === 0));
  }
  assert.equal(await page.locator("[data-nextjs-dialog], nextjs-portal").count(), 0);
  assert.equal(await page.getByRole("heading", { name: /Zenith could not start|This screen could not be rendered|This screen stopped rendering/ }).count(), 0);
  if (route === MISSING_ROUTE) {
    await page.getByRole("heading", { name: "404", exact: true }).waitFor();
    await page.getByText("This page could not be found.", { exact: true }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Return to Zenith", exact: true }).getAttribute("href"), "/");
    for (const entry of errors.get(page)!.slice(errorStart)) {
      if (entry.level === "error" && entry.url === base + MISSING_ROUTE &&
        entry.text === "Failed to load resource: the server responded with a status of 404 (Not Found)")
        entry.expected = "Validated missing-page HTTP 404 and recovery link";
    }
  }
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Document overflows horizontally");
}

async function themeApplied(page: Page, theme: Theme) {
  const expectedBody = new URL(page.url()).pathname === "/" && theme !== "amoled" ? LANDING.ground : GROUNDS[theme];
  // Observe the resolved preference and actual paint together: background tabs
  // can expose the new attribute before their computed colors catch up.
  try {
    await page.waitForFunction(({ theme, expectedBody }) =>
      (document.documentElement.dataset.theme ?? "dark") === theme && getComputedStyle(document.body).backgroundColor === expectedBody,
    { theme, expectedBody });
  } catch (error) {
    const state = await page.evaluate(() => ({ url: location.href, preference: document.documentElement.dataset.themePreference,
      resolved: document.documentElement.dataset.theme ?? "dark", background: getComputedStyle(document.body).backgroundColor }));
    throw new Error(`Theme did not finish painting ${theme}: ${JSON.stringify(state)}`, { cause: error });
  }
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), expectedBody);
  if (theme === "amoled") {
    // Wait for the paint, as the body check above does: right after client navigation the
    // nearest painted ancestor of <main> can still be the previous route's surface.
    // Real functions, not strings: the page's CSP refuses to evaluate a string, so a string poll never waits.
    await page.waitForFunction((expected) => {
      let node: Element | null = document.querySelector("main");
      while (node && ["rgba(0, 0, 0, 0)", "transparent"].includes(getComputedStyle(node).backgroundColor)) node = node.parentElement;
      return !!node && getComputedStyle(node).backgroundColor === expected;
    }, GROUNDS.amoled, { timeout: 10_000 }).catch(() => undefined);
    const ground = await page.evaluate(() => {
      let node: Element | null = document.querySelector("main");
      while (node && ["rgba(0, 0, 0, 0)", "transparent"].includes(getComputedStyle(node).backgroundColor)) node = node.parentElement;
      return node ? getComputedStyle(node).backgroundColor : "transparent";
    });
    assert.equal(ground, GROUNDS.amoled, "The visible primary surface must be true black");
  }
}

/** These protected operations deliberately refuse the unauthenticated demo.
 * Validate the exact refusal AND recovery UI before classifying its resource
 * console entry. Unexpected endpoints/statuses and every pageerror still fail.
 */
async function unavailableDemoRoute(page: Page, route: "/integrations" | "/invite") {
  const integration = route === "/integrations";
  const endpoint = base + (integration ? "/api/integrations/agent" : "/api/workspace/invitations");
  const status = integration ? 503 : 401;
  const start = errors.get(page)!.length;
  const responsePromise = page.waitForResponse((response) => response.url() === endpoint && response.request().method() === "GET");
  const consolePromise = page.waitForEvent("console", { predicate: (message) => message.type() === "error" &&
    message.location().url === endpoint && message.text().startsWith("Failed to load resource:") &&
    message.text().includes(`status of ${status}`) });
  await rendered(page, route);
  const [response] = await Promise.all([responsePromise, consolePromise]);
  assert.equal(response.status(), status);
  const payload = await response.json();
  if (integration) {
    assert.equal(payload.error.code, "control_disabled");
    assert.match(payload.error.message, /Agent control is not enabled on this deployment/);
    await page.getByText("This workspace's integrations could not be read", { exact: true }).waitFor();
    await page.getByText(/Agent control is not enabled on this deployment/).waitFor();
    assert.equal(await page.getByRole("button", { name: /Authorize client|Approve proposal/ }).count(), 0);
  } else {
    assert.equal(payload.error.message, "This changes your account, and nobody is signed in.");
    assert.match(payload.error.fix, /This server runs in local demo mode/);
    await page.getByText("Invitations could not be loaded", { exact: true }).waitFor();
    await page.getByText(payload.error.message, { exact: true }).waitFor();
    await page.getByText(/This server runs in local demo mode/).waitFor();
    assert.equal(await page.getByRole("button", { name: /^Accept invitation/ }).count(), 0);
  }
  await page.getByRole("button", { name: "Try again", exact: true }).waitFor();
  for (const entry of errors.get(page)!.slice(start)) {
    if (entry.level === "error" && entry.url === endpoint && entry.text.startsWith("Failed to load resource:") && entry.text.includes(`status of ${status}`))
      entry.expected = `${route}: validated ${status} unavailable state in local demo`;
  }
}

async function withinViewport(panel: Locator) {
  const fits = await panel.evaluate(async (el) => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const rect = el.getBoundingClientRect();
    return rect.left >= -1 && rect.top >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1;
  });
  assert(fits, "Overlay must remain inside the viewport");
}

/** The full theme choice lives in two places: the public pages' "Theme:" menu and,
 * inside the product, the avatar ("Account menu") popover. The top bar's moon/sun
 * button only flips Light and Dark and is not a picker. */
async function openThemeMenu(page: Page) {
  const picker = page.locator('button[aria-label^="Theme:"]:visible');
  const standalone = (await picker.count()) > 0;
  await (standalone ? picker : page.getByRole("button", { name: /^Account menu/ })).first().click();
  const menu = standalone ? page.getByRole("menu", { name: "Theme", exact: true }) : page.getByRole("menu", { name: /^Account menu/ });
  await menu.waitFor();
  assert(await menu.evaluate((el) => el.parentElement === document.body), "Theme menu must portal to the themed body");
  await withinViewport(menu);
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches))
    assert(await menu.getByRole("menuitemradio").evaluateAll((items) => items.every((item) => {
      const rect = item.getBoundingClientRect(); return rect.height >= 44 && rect.width >= 44;
    })), "Mobile theme choices must provide 44px touch targets");
  return menu;
}

async function choose(page: Page, label: string) {
  const menu = await openThemeMenu(page);
  await menu.getByRole("menuitemradio", { name: new RegExp(`^${label}`) }).click();
  await menu.waitFor({ state: "hidden" });
}

async function liveSwitch(page: Page, theme: Theme, surface: Locator, verify: (theme: Theme) => Promise<void>) {
  const mounted = await surface.elementHandle();
  assert(mounted);
  try {
    for (const next of [theme === "amoled" ? "light" : "amoled", theme] as Theme[]) {
      await choose(page, THEMES[next]);
      await themeApplied(page, next);
      assert(await mounted.evaluate((el) => el.isConnected), "Theme changes must retain the mounted interface");
      await verify(next);
    }
  } finally {
    await mounted.dispose();
    if (await page.evaluate((expected) => document.documentElement.dataset.themePreference !== expected, theme))
      await choose(page, THEMES[theme]);
  }
}

async function prepaint(context: BrowserContext, theme: Theme, label: string) {
  const page = await context.newPage();
  observe(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/_next\/.*\.js(?:\?.*)?$/, async (route) => { await gate; await route.continue(); });
  await check(`${label}/pre-hydration`, page, async () => {
    // Blocking external Next scripts leaves the real synchronous head bootstrap
    // running. The assertion observes its paint before React can correct it.
    await page.goto(base + "/overview", { waitUntil: "commit" });
    await page.waitForFunction(() => !!document.body && !!document.querySelector("main"));
    await page.waitForFunction((color) => getComputedStyle(document.body).backgroundColor === color, GROUNDS[theme]);
    await themeApplied(page, theme);
    const before = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    release();
    await page.waitForLoadState("domcontentloaded");
    // Next scripts are async: DOMContentLoaded can precede hydration. The
    // account button is server-rendered, so wait until React has attached its
    // props to it; only then can the one menu click not be lost on an inert SSR button.
    await page.waitForFunction(() => {
      const button = document.querySelector('button[aria-label^="Account menu"]');
      return !!button && Object.keys(button).some((key) => key.startsWith("__reactProps$"));
    });
    await openThemeMenu(page); // proves the client actually hydrated
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute("data-theme")), before);
    await themeApplied(page, theme);
  });
  release();
  await page.close();
}

async function interactions(page: Page, theme: Theme, label: string, mobile: boolean) {
  await check(`${label}/themed-select`, page, async () => {
    // The old Environment select became a top-bar pill (covered by environment-pill
    // below). The Observe "Log level" filter renders only once the simulated stream has
    // produced more than one level, so it is absent on some runs; the Activity filters
    // always render with fixed options and use the same themed Select.
    await rendered(page, "/p/atlas/activity?env=env-staging");
    const select = page.getByRole("combobox", { name: "Filter by result", exact: true });
    await select.click();
    const list = page.getByRole("listbox", { name: "Filter by result", exact: true });
    await list.waitFor(); await withinViewport(list);
    assert(await list.evaluate((el) => el.parentElement === document.body), "Select options must escape clipping containers");
    assert.equal(await select.evaluate((el) => el.tagName), "BUTTON", "The visible trigger must not open a system select");
    const contrast = await list.evaluate((el) => {
      const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d")!;
      const background = getComputedStyle(el).backgroundColor;
      return [...el.querySelectorAll('[role="option"]:not([aria-disabled="true"])')].map((option) => {
        const style = getComputedStyle(option);
        // Keep callbacks anonymous: tsx's named-function helper lives in Node,
        // while this callback is serialized and evaluated in the browser.
        const [ink, surface] = [style.color, style.backgroundColor].map((color) => {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = background; context.fillRect(0, 0, 1, 1);
          context.fillStyle = color; context.fillRect(0, 0, 1, 1);
          const channels = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map((value) => {
            const channel = value / 255; return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
          });
          return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
        });
        return (Math.max(ink, surface) + .05) / (Math.min(ink, surface) + .05);
      });
    });
    assert(contrast.length > 0 && contrast.every((ratio) => ratio >= 4.5), `Dropdown text contrast: ${contrast.join(", ")}`);
    if (mobile) assert(await list.getByRole("option").evaluateAll((items) => items.every((el) => el.getBoundingClientRect().height >= 44)), "Select options need 44px touch targets");
    await list.getByRole("option", { name: "Failed", exact: true }).click();
    await list.waitFor({ state: "hidden" });
    assert.match(await select.innerText(), /Failed/);
    await select.press("ArrowDown");
    await select.press("Home");
    await select.press("Enter");
    assert.match(await select.innerText(), /Any result/);
    await select.click();
    await select.press("End");
    await select.press("Escape");
    assert.match(await select.innerText(), /Any result/, "Escape must cancel the highlighted change");
    assert(await select.evaluate((el) => document.activeElement === el), "Focus must remain on the dropdown trigger");
    await select.click(); // retain the actual menu in the evidence screenshot
    await themeApplied(page, theme);
  }, true);
  await check(`${label}/environment-pill`, page, async () => {
    // Replaces the old Environment combobox: the picker is now a dialog popover
    // opened from the top-bar pill. Same properties: themed, portaled out of
    // clipping containers, inside the viewport, Escape restores trigger focus.
    await rendered(page, "/p/atlas/observe?env=env-staging");
    const pill = page.getByRole("button", { name: /^Environment: staging/ });
    await pill.click();
    const popover = page.getByRole("dialog", { name: "Environments", exact: true });
    await popover.waitFor(); await withinViewport(popover);
    assert(await popover.evaluate((el) => el.parentElement === document.body), "Environment picker must escape clipping containers");
    assert.equal(await popover.getByRole("button", { name: /^production/ }).count(), 1, "The picker must list production");
    if (mobile) assert(await popover.getByRole("button", { name: /^(staging|production)/ }).evaluateAll((items) =>
      items.every((el) => el.getBoundingClientRect().height >= 44)), "Environment choices need 44px touch targets");
    await themeApplied(page, theme);
    await page.keyboard.press("Escape");
    await popover.waitFor({ state: "hidden" });
    assert(await pill.evaluate((el) => document.activeElement === el), "Escape must close the picker and restore the pill's focus");
    assert.match(new URL(page.url()).search, /env=env-staging/, "Dismissing must not switch environment");
    await pill.click(); // retain the open picker in the evidence screenshot
    await popover.waitFor();
  }, true);
  await check(`${label}/keyboard-and-portals`, page, async () => {
    await rendered(page, "/overview");
    const menu = await openThemeMenu(page);
    await page.keyboard.press("Home");
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowUp");
    assert.match(await page.evaluate(() => document.activeElement?.textContent ?? ""), /^AMOLED Dark/);
    const focus = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement!);
      return { width: parseFloat(style.outlineWidth), style: style.outlineStyle };
    });
    assert(focus.width >= 2 && focus.style !== "none", "Keyboard menu focus must be visible");
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    const account = page.getByRole("button", { name: /^Account menu/ });
    assert(await account.evaluate((el) => document.activeElement === el), "Escape must restore focus to the account button");
    await themeApplied(page, theme);
    // The palette has no visible trigger any more: it opens from the keyboard.
    await page.keyboard.press("Control+k");
    // A first-visit coach mark (non-modal role="dialog") may be on screen too: the palette is the modal one.
    const dialog = page.locator('[role="dialog"][aria-modal="true"]');
    await dialog.waitFor();
    await withinViewport(dialog);
    assert(await dialog.evaluate((el) => el.parentElement?.parentElement === document.body));
    await page.getByRole("combobox", { name: "Search screens and actions", exact: true }).fill("Source");
    await page.getByRole("option").first().waitFor();
  }, true);
  await check(`${label}/command-palette-dismiss`, page, async () => {
    const search = page.getByRole("combobox", { name: "Search screens and actions", exact: true });
    await search.waitFor();
    await search.press("Escape");
    await page.getByRole("dialog", { name: "Go to a screen, or to the screen that owns an action", exact: true }).waitFor({ state: "hidden" });
    const trigger = page.getByRole("button", { name: /^Account menu/ });
    assert(await trigger.evaluate((el) => document.activeElement === el), "Escape must dismiss the search palette and restore the focus it was opened from");
  });
  await check(`${label}/map-and-add-service-panel`, page, async () => {
    await rendered(page, "/p/atlas");
    await page.locator(".react-flow__node").first().waitFor();
    assert((await page.locator(".react-flow__edge path").count()) > 0, "Seeded bindings must render");
    const canvas = page.locator(".react-flow"), viewport = page.locator(".react-flow__viewport");
    const initialTransform = await viewport.getAttribute("style");
    if (mobile) { // phones fold the zoom tools into one menu button
      await page.getByRole("button", { name: /^Zoom \d+%, canvas view options$/ }).click();
      await page.getByRole("menuitem", { name: "Zoom in", exact: true }).click();
      await page.keyboard.press("Escape");
    } else await page.getByRole("button", { name: "Zoom in", exact: true }).click();
    await page.waitForFunction((before) => document.querySelector(".react-flow__viewport")?.getAttribute("style") !== before, initialTransform);
    const transform = await viewport.getAttribute("style");
    await liveSwitch(page, theme, canvas, async (next) => {
      assert.equal(await canvas.evaluate((el) => getComputedStyle(el).backgroundColor), COLORS[next].canvas);
      assert.equal(await viewport.getAttribute("style"), transform, "A theme change must preserve graph zoom/pan");
      assert((await page.locator(".react-flow__edge path").count()) > 0);
    });
    const node = page.locator('.react-flow__node [role="button"]').first();
    await node.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").first().waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert(await node.evaluate((el) => document.activeElement === el), "Closing the inspector must restore focus to the node");
    // The canvas "Import" button and dialog were removed by the redesign (ImportDialog is
    // no longer mounted anywhere); the nearest dialog reachable from the canvas is the
    // Add service panel, which takes the same typed input.
    await page.getByRole("link", { name: "Add service", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add service", exact: true });
    await dialog.waitFor(); await withinViewport(dialog);
    const input = dialog.getByRole("textbox", { name: "Search services", exact: true });
    await input.fill("postgres");
    assert.equal(await input.inputValue(), "postgres");
    await themeApplied(page, theme);
  }, true);
  await check(`${label}/source-editor`, page, async () => {
    await rendered(page, "/p/atlas/source");
    await page.getByRole("radio", { name: "Edit", exact: true }).click();
    const input = page.getByRole("textbox", { name: "Manifest JSON", exact: true });
    const original = await input.inputValue();
    try {
      await input.fill(original + "\n");
      await input.press("End");
      assert.equal(await input.inputValue(), original + "\n");
      await liveSwitch(page, theme, input, async (next) => {
        assert.equal(await input.inputValue(), original + "\n", "Unsaved editor content must survive a theme change");
        assert.equal(await input.evaluate((el) => getComputedStyle(el).color), COLORS[next].ink);
        assert.equal(await page.locator(".ui-source-editor").evaluate((el) => getComputedStyle(el).backgroundColor), COLORS[next].panel);
      });
    } finally { await input.fill(original); } // no saved application mutations or leftover beforeunload guard
  }, true);
  await check(`${label}/logs-and-charts`, page, async () => {
    await rendered(page, "/p/atlas/observe?env=env-staging");
    await page.getByRole("log").first().waitFor();
    await page.getByRole("img", { name: /Lines per minute/ }).waitFor();
    assert((await page.getByRole("meter").count()) > 0);
    const search = page.getByRole("textbox", { name: "Search these log lines", exact: true });
    await search.fill("theme gate missing line");
    await page.getByText("No line matches these filters", { exact: true }).waitFor();
    const log = page.getByRole("log").first(), chart = page.getByRole("img", { name: /Lines per minute/ });
    await liveSwitch(page, theme, log, async (next) => {
      assert.equal(await search.inputValue(), "theme gate missing line", "Log filtering must survive a theme change");
      assert.equal(await log.evaluate((el) => getComputedStyle(el.parentElement!).backgroundColor), COLORS[next].panel);
      assert.equal(await chart.locator("polyline").evaluate((el) => getComputedStyle(el).stroke), COLORS[next].accent);
    });
    await search.fill("");
    await page.getByRole("log").first().scrollIntoViewIfNeeded();
    await themeApplied(page, theme);
  }, true);
  await loadingChecks(page, theme, label);
}

async function loadingChecks(page: Page, theme: Theme, label: string) {
  // Hold real project responses, not fabricated data. Both the GET and SSE
  // transport must wait so the actual initial-data fallback is observable.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const projectRequests = /\/api\/projects\/atlas(?:\/stream)?(?:\?.*)?$/;
  await page.route(projectRequests, async (route) => { await gate; await route.continue(); });
  try {
    await check(`${label}/contextual-skeleton`, page, async () => {
      await rendered(page, "/p/atlas/source", { allowLoading: true });
      const loading = page.locator('[data-screen-loading="canvas"]');
      await loading.waitFor();
      assert.equal(await loading.getByRole("status").count(), 1);
      assert.equal(await loading.locator('[aria-busy="true"]').count(), 1);
      assert.equal(await loading.evaluate((el) => getComputedStyle(el).position), "static");
      // The shell must stay interactive while the project loads: the top bar carries
      // the project breadcrumb and account menu on every viewport (no drawer any more).
      await page.getByRole("banner").waitFor();
      assert(await page.getByRole("navigation", { name: "Project", exact: true }).isVisible());
      assert(await page.getByRole("button", { name: /^Account menu/ }).isEnabled());
      const skeleton = loading.locator("[data-skeleton]").first();
      assert.equal(await skeleton.evaluate((el) => getComputedStyle(el).animationName), "none");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.waitForFunction(() => getComputedStyle(document.querySelector("[data-skeleton]")!).animationName !== "none");
      await themeApplied(page, theme);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      assert.equal(await page.locator('[data-page-curtain], .zenith-boot, .zenith-route-loading, .zl').count(), 0);
    }, true);
  } finally {
    release();
    // Drain active handlers before removing them; removing a held handler can
    // otherwise auto-continue a route just before our continuation resumes.
    await page.unrouteAll({ behavior: "wait" });
  }
  await check(`${label}/uninterrupted-tab-navigation`, page, async () => {
    await page.getByRole("radio", { name: "Edit", exact: true }).waitFor();
    // The top bar and the project toolbar belong to the shell: both must survive tab changes.
    const header = await page.getByRole("banner").elementHandle();
    const toolbar = await page.getByRole("region", { name: "Project toolbar", exact: true }).elementHandle();
    assert(header && toolbar);
    // Observe the entire navigation, including short-lived overlays which a
    // screenshot taken after the destination settles would otherwise miss.
    await page.evaluate(() => {
      const selector = '[data-page-curtain], .zenith-boot, .zenith-route-loading';
      const state = { seen: Boolean(document.querySelector(selector)), observer: new MutationObserver(() => {
        if (document.querySelector(selector)) state.seen = true;
      }) };
      state.observer.observe(document.body, { childList: true, subtree: true });
      (window as typeof window & { __themeNavigation?: typeof state }).__themeNavigation = state;
    });
    try {
      // The side navigation became the toolbar's "Project views" tabs (Observe and
      // Navigator are no longer tabs; Logs and Overview are the nearest equivalents).
      for (const [name, route] of [["Overview", "/p/atlas/overview"], ["Logs", "/p/atlas/logs"]]) {
        await page.getByRole("navigation", { name: "Project views", exact: true }).getByRole("link", { name, exact: true }).click();
        await page.waitForURL((url) => url.pathname === route);
        await page.getByRole("heading", { level: 1 }).first().waitFor();
        await page.waitForFunction(() => [...document.querySelectorAll("main [data-screen-loading]")]
          .every((element) => element.getClientRects().length === 0));
        await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        assert(await header.evaluate((el) => el.isConnected), "Tab changes must preserve the shell header");
        assert(await toolbar.evaluate((el) => el.isConnected), "Tab changes must preserve the project toolbar");
      }
      const sawCurtain = await page.evaluate(() =>
        (window as typeof window & { __themeNavigation?: { seen: boolean } }).__themeNavigation!.seen);
      assert.equal(sawCurtain, false, "Internal tabs must never mount the logo curtain, including with normal motion");
      await themeApplied(page, theme);
    } finally {
      await page.evaluate(() => {
        const scope = window as typeof window & { __themeNavigation?: { observer: MutationObserver } };
        scope.__themeNavigation?.observer.disconnect(); delete scope.__themeNavigation;
      });
      await header.dispose(); await toolbar.dispose();
      await page.emulateMedia({ reducedMotion: "reduce" });
    }
  });
}

async function landingChecks(page: Page, theme: Theme, label: string, intakeOpen: boolean) {
  // The local demo resolves /api/me to a workspace CTA. Hold its real response
  // to exercise the existing visitor/loading dialog; never replace auth data.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const identity = /\/api\/me(?:\?|$)/;
  await page.route(identity, async (route) => { await gate; await route.continue(); });
  try {
    await check(`${label}/landing-${intakeOpen ? "open" : "closed"}-visitor-load`, page, async () => {
      await rendered(page, "/");
      await themeApplied(page, theme);
      // The V2 runtime adds pf-js once it installs the Plan first interaction.
      await page.locator("#plan-first.pf-js").waitFor({ state: "attached" });
    });
    if (!results.at(-1)?.ok) return;

    if (!intakeOpen) await check(`${label}/landing-plan-keyboard`, page, async () => {
      const tabs = page.getByRole("tablist", { name: "How a change reaches production" });
      const infra = tabs.getByRole("tab", { name: "Infrastructure plan" });
      const cost = tabs.getByRole("tab", { name: "Cost preview" });
      const rollback = tabs.getByRole("tab", { name: "Rollbacks" });
      await tabs.scrollIntoViewIfNeeded();
      await infra.focus();
      await infra.press("ArrowRight");
      assert.equal(await cost.getAttribute("aria-selected"), "true");
      assert(await cost.evaluate((el) => document.activeElement === el), "ArrowRight must move focus");
      await page.getByRole("tabpanel", { name: "Cost preview" }).getByRole("heading", { name: "Know the cost before you ship" }).waitFor();
      await cost.press("End");
      assert.equal(await rollback.getAttribute("aria-selected"), "true");
      assert.equal(await tabs.getByRole("tab", { selected: true }).count(), 1);
      const example = page.getByRole("tabpanel", { name: "Rollbacks" }).getByText("Example rollout complete.", { exact: true });
      await example.waitFor();
      assert(await example.isVisible(), "Illustration must be labeled as an example");
    }, true);
    await check(`${label}/landing-visitor-${intakeOpen ? "open-dialog" : "closed-intake"}`, page, async () => {
      await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
      const trigger = page.locator('a[data-zenith-cta][href="/waitlist"]:visible').first();
      if (!intakeOpen) {
        assert.match(await trigger.innerText(), /Check early access/);
        assert.equal(await trigger.getAttribute("aria-haspopup"), null);
        await trigger.click();
        await page.waitForURL((url) => url.pathname === "/waitlist");
        await page.getByText(/New sign-ups are paused/).waitFor();
        assert.equal(await page.getByRole("textbox", { name: /^Email$/ }).count(), 0);
        assert.equal(await page.locator("dialog:modal").count(), 0);
        return;
      }
      assert.equal(await trigger.getAttribute("aria-haspopup"), "dialog");
      await trigger.click();
      const dialog = page.locator("dialog:modal");
      await dialog.waitFor(); await withinViewport(dialog);
      const backdrop = await dialog.evaluate((el) => getComputedStyle(el, "::backdrop").backgroundColor);
      assert.match(backdrop, theme === "amoled" ? /^rgba\(0, 0, 0, 0\.78\)$/ : /^rgba\(9, 11, 20, 0\.[6-9]/);
      const email = dialog.getByRole("textbox", { name: /^Email$/ });
      await email.fill("theme-check@example.invalid");
      if (theme === "amoled") {
        assert.equal(await dialog.locator(":scope > div").evaluate((el) => getComputedStyle(el).backgroundColor), LANDING.amoledPanel);
        assert.equal(await email.evaluate((el) => getComputedStyle(el).color), LANDING.amoledInk);
      }
      await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" });
      assert(await trigger.evaluate((el) => document.activeElement === el), "Native dialog must restore its trigger focus");
      await trigger.click(); await dialog.waitFor(); // retain the open modal in the screenshot
    }, true);
  } finally {
    await page.keyboard.press("Escape").catch(() => {});
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
}

async function syncChecks(context: BrowserContext) {
  const page = await context.newPage(), peer = await context.newPage();
  observe(page); observe(peer);
  await check("preferences/system-cross-tab-fallback", page, async () => {
    await rendered(page, "/login"); await rendered(peer, "/login");
    await choose(page, "System");
    await page.emulateMedia({ colorScheme: "light" }); await themeApplied(page, "light");
    await page.emulateMedia({ colorScheme: "dark" }); await themeApplied(page, "dark");
    await choose(peer, "AMOLED Dark"); await themeApplied(page, "amoled");
    await page.emulateMedia({ colorScheme: "light" }); await themeApplied(page, "amoled");
    await page.reload({ waitUntil: "domcontentloaded" }); await themeApplied(page, "amoled");
    await page.evaluate(() => localStorage.setItem("zenith-theme", "invalid-old-value"));
    await rendered(page, "/overview"); await themeApplied(page, "dark");
    assert.deepEqual(unexpected(peer), [], "Peer page must have no console errors");
  });
  await page.close(); await peer.close();
}

async function browser(): Promise<Browser> {
  const explicit = process.env.CHROME_EXECUTABLE_PATH ?? process.env.ZENITH_BROWSER_EXECUTABLE;
  if (explicit) return chromium.launch({ executablePath: explicit, headless: true });
  const candidates = [{ channel: "chrome" }, { channel: "msedge" },
    ...["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"].filter(fs.existsSync).map((executablePath) => ({ executablePath }))];
  const failures: string[] = [];
  for (const options of candidates) {
    try { return await chromium.launch({ ...options, headless: true }); }
    catch (error) { failures.push(String(error)); }
  }
  throw new Error(`No usable installed browser. Set CHROME_EXECUTABLE_PATH.\n${failures.join("\n")}`);
}

async function child(args: string[], env: NodeJS.ProcessEnv) {
  const subprocess = spawn(process.execPath, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  subprocess.stdout.on("data", (chunk) => { output += chunk; }); subprocess.stderr.on("data", (chunk) => { output += chunk; });
  await new Promise<void>((resolve, reject) => {
    subprocess.once("error", reject);
    subprocess.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`Seed exited ${code}: ${output}`)));
  });
}

async function stopServer(server?: ChildProcess) {
  if (!server || server.exitCode !== null || server.signalCode !== null || !server.pid) return;
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(() => server.kill("SIGKILL"), 3000);
    server.once("exit", () => { clearTimeout(timeout); resolve(); });
    server.kill("SIGTERM");
  });
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "zenith-theme-"));
  let chrome: Browser | undefined, server: ChildProcess | undefined, serverLog = "";
  try {
    assert(fs.existsSync(".next/BUILD_ID"), "Run npm run build before the production browser gate");
    chrome = await browser();
    // ZENITH_DEMO_MODE=1: this gate runs the keyless local demo on purpose, and
    // since D1 a production server without keys refuses to boot without the flag.
    const env: NodeJS.ProcessEnv = { ...process.env, ZENITH_DATA: data, ZENITH_STORE: "file", ZENITH_FAST: "1", ZENITH_AGENT_CONTROL: "0", NODE_ENV: "production", ZENITH_DEMO_MODE: "1",
      NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "", SUPABASE_SERVICE_ROLE_KEY: "" };
    delete env.ZENITH_HOSTED_STORE;
    for (const intakeOpen of [false, true]) {
      // Exercise actual server-side flags on separate loopback processes and stores.
      // No auth data is fabricated; neither path submits the waitlist form.
      const serverEnv = { ...env, ZENITH_DATA: path.join(data, intakeOpen ? "open" : "closed"),
        ZENITH_WAITLIST_ENABLED: intakeOpen ? "1" : "0", ZENITH_WAITLIST_RATE_LIMIT_SECRET: randomUUID() };
      fs.mkdirSync(serverEnv.ZENITH_DATA, { recursive: true });
      await child(["--import", "tsx", "scripts/seed.ts"], serverEnv);
      const socket = net.createServer();
      await new Promise<void>((resolve, reject) => { socket.once("error", reject); socket.listen(0, "127.0.0.1", resolve); });
      const port = (socket.address() as net.AddressInfo).port;
      await new Promise<void>((resolve) => socket.close(() => resolve()));
      base = `http://127.0.0.1:${port}`;
      const application = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], { env: serverEnv, stdio: ["ignore", "pipe", "pipe"] });
      server = application;
      let startupError: Error | undefined;
      application.once("error", (error) => { startupError = error; });
      application.stdout.on("data", (chunk) => { serverLog += chunk; }); application.stderr.on("data", (chunk) => { serverLog += chunk; });
      const deadline = Date.now() + 60_000;
      for (;;) {
        assert(!startupError && application.exitCode === null, `Production server exited: ${startupError ?? serverLog}`);
        try { if ((await fetch(base + "/login", { signal: AbortSignal.timeout(2000) })).ok) break; } catch { /* Starting. */ }
        assert(Date.now() < deadline, `Production server did not become ready: ${serverLog}`);
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      const bootstrap = await fetch(base + "/api/bootstrap");
      assert(bootstrap.ok && (await bootstrap.json()).auth?.configured === false,
        "Build this gate's app without NEXT_PUBLIC_SUPABASE_* keys; it exercises the existing local demo");
      for (const [device, viewport] of Object.entries(VIEWPORTS)) for (const theme of Object.keys(THEMES) as Theme[]) {
        const context = await chrome.newContext({ viewport, reducedMotion: "reduce", colorScheme: "light", hasTouch: device === "mobile" });
        const page = await context.newPage(); observe(page);
        const label = `${device}/${theme}`;
        const full = !intakeOpen && !process.argv.includes("--landing-only");
        await check(`${label}/${intakeOpen ? "open" : "closed"}-select-persist`, page, async () => {
          await rendered(page, "/login"); await choose(page, THEMES[theme]); await themeApplied(page, theme);
          assert.equal(await page.evaluate(() => localStorage.getItem("zenith-theme")), theme);
          await page.reload({ waitUntil: "domcontentloaded" }); await themeApplied(page, theme);
          if (!full) return;
          await page.getByRole("link", { name: "Continue in demo mode", exact: true }).click();
          await page.waitForURL(base + "/overview"); await themeApplied(page, theme);
        });
        if (full) await prepaint(context, theme, label);
        if (full) for (const route of ROUTES) await check(`${label}/${route === "/" ? "landing" : route.slice(1)}`, page, async () => {
          if (route === "/integrations" || route === "/invite") await unavailableDemoRoute(page, route);
          else await rendered(page, route);
          await themeApplied(page, theme);
          assert.equal(await page.locator("select:not([data-select-native]):visible").count(), 0, "Application dropdowns must use the themed UI");
        }, SHOTS.has(route));
        if (full) await interactions(page, theme, label, device === "mobile");
        await landingChecks(page, theme, label, intakeOpen);
        if (full && device === "desktop" && theme === "amoled") await syncChecks(context);
        const pageErrors = unexpected(page);
        results.push({ name: `${label}/${intakeOpen ? "open" : "closed"}-console-health`, ok: pageErrors.length === 0, detail: pageErrors.map((entry) => `${entry.text} ${entry.url ?? entry.stack ?? ""}`).join("\n") || undefined });
        await context.close();
      }
      await stopServer(server);
      server = undefined;
    }
  } catch (error) {
    results.push({ name: "environment", ok: false, detail: String(error) });
  } finally {
    await chrome?.close();
    await stopServer(server);
    fs.writeFileSync(path.join(OUT, "server.log"), serverLog);
    fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ date: new Date().toISOString(), browser: "installed Chromium via playwright-core", viewports: VIEWPORTS, results, console: consoleLog,
      limitations: ["Seeded local demo; authenticated Supabase/OAuth and hosted runtime details are not exercised.", "Screenshots are evidence for human review, not a pixel-diff baseline."] }, null, 2));
    fs.rmSync(data, { recursive: true, force: true });
  }
  console.log(`${results.filter((r) => r.ok).length}/${results.length} theme checks passed. Evidence: ${OUT}`);
  process.exitCode = results.some((r) => !r.ok) ? 1 : 0;
}

void main();
