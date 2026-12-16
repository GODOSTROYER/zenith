import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("src/app/globals.css", "utf8");
const root = css.match(/:root\s*\{([\s\S]*?)\}/)![1];
const light = css.match(/\[data-theme="light"\]\s*\{([\s\S]*?)\}/)![1];
const amoled = css.match(/\[data-theme="amoled"\]\s*\{([\s\S]*?)\}/)![1];
const themes = { dark: "", light, amoled };
type Theme = keyof typeof themes;
const colors = (block: string) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[\da-f]{6});/gi)].map((match) => [match[1], match[2]]));
function luminance(hex: string) {
  const rgb = hex.slice(1).match(/../g)!.map((value) => parseInt(value, 16) / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}
function contrast(a: string, b: string) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}
// Every surface text can sit on: page, chrome, card, raised, canvas and the inset tile.
const SURFACES = ["bg0", "bg1", "bg2", "bg3", "canvas", "inset"];

it.each(Object.keys(themes) as Theme[])("keeps %s body, metadata and action labels readable", (theme) => {
  const tokens = { ...colors(root), ...colors(themes[theme]) };
  for (const foreground of ["ink", "ink-mute", "ink-faint", "signal-text", "ok", "warn", "err", "info", "prod", "nav-accent"])
    for (const background of SURFACES)
      expect(contrast(tokens[foreground], tokens[background]), `${theme}: ${foreground} on ${background}`).toBeGreaterThanOrEqual(4.5);
  // The design puts dark text on the orange fill in every theme.
  for (const background of ["signal", "signal-strong"])
    expect(contrast(tokens["on-signal"], tokens[background]), `${theme}: on-signal on ${background}`).toBeGreaterThanOrEqual(4.5);
  expect(contrast(tokens["on-danger"], tokens.err)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(tokens["on-nav"], tokens["nav-accent"])).toBeGreaterThanOrEqual(4.5);
  for (const foreground of ["on-coach", "coach-mute"])
    expect(contrast(tokens[foreground], tokens.coach), `${theme}: ${foreground} on coach`).toBeGreaterThanOrEqual(4.5);
});

it.each(Object.keys(themes) as Theme[])("keeps %s keyboard focus and the orange fill visible on every surface", (theme) => {
  const tokens = { ...colors(root), ...colors(themes[theme]) };
  for (const background of SURFACES)
    expect(contrast(tokens.focus, tokens[background]), `${theme}: focus on ${background}`).toBeGreaterThanOrEqual(3);
  // The fill itself is a large, non-text mark: it must hold 3:1 against the page.
  expect(contrast(tokens.signal, tokens.bg0), `${theme}: signal on bg0`).toBeGreaterThanOrEqual(3);
});

function composite(color: string, background: string) {
  if (color.startsWith("#")) return color;
  const [r, g, b, alpha] = color.match(/[\d.]+/g)!.map(Number);
  const base = background.slice(1).match(/../g)!.map((part) => parseInt(part, 16));
  return "#" + [r, g, b].map((channel, i) => Math.round(channel * alpha + base[i] * (1 - alpha)).toString(16).padStart(2, "0")).join("");
}

it.each(Object.keys(themes) as Theme[])("keeps %s status chips and selected labels readable on tinted surfaces", (theme) => {
  const block = root + themes[theme];
  const values = Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]));
  for (const [foreground, tint] of [["signal-text", "signal-dim"], ["ink", "signal-dim"], ["ok", "ok-dim"], ["warn", "warn-dim"], ["err", "err-dim"], ["info", "info-dim"], ["nav-accent", "nav-dim"], ["prod", "warn-dim"]]) {
    for (const surface of SURFACES) {
      expect(contrast(values[foreground], composite(values[tint], values[surface])), `${theme}: ${foreground} on ${tint}/${surface}`).toBeGreaterThanOrEqual(4.5);
    }
  }
});

it("distinguishes AMOLED controls, essential diagram lines and keyboard focus from every surface", () => {
  const tokens = { ...colors(root), ...colors(amoled) };
  expect(tokens.bg0).toBe("#000000");
  expect(new Set([tokens.bg0, tokens.bg1, tokens.bg2, tokens.bg3]).size).toBe(4);
  for (const foreground of ["control-line", "line-strong", "signal", "focus", "nav-accent"])
    for (const background of SURFACES)
      expect(contrast(tokens[foreground], tokens[background]), `${foreground} against ${background}`).toBeGreaterThanOrEqual(3);
});

it("keeps AMOLED brand and status accents identical to Dark", () => {
  const overrides = colors(amoled);
  for (const token of ["signal", "signal-strong", "signal-text", "on-signal", "focus", "nav-accent", "ok", "warn", "err", "info", "prod"])
    expect(overrides[token], `${token} inherits Dark`).toBeUndefined();
});

it("exposes every colour and radius token as a Tailwind utility", () => {
  const theme = css.match(/@theme inline\s*\{([\s\S]*?)\}/)![1];
  const declared = Object.keys(colors(root)).concat(Object.keys(Object.fromEntries([...root.matchAll(/--([\w-]+):\s*rgba/g)].map((m) => [m[1], 1]))));
  expect(declared.length).toBeGreaterThan(30);
  for (const token of declared.filter((name) => !name.startsWith("gimbal-") && !name.startsWith("r-")))
    expect(theme, `bg-${token} / text-${token}`).toContain(`--color-${token}: var(--${token});`);
  for (const radius of ["card", "ctl", "pill"])
    expect(theme, `rounded-${radius}`).toContain(`--radius-${radius}: var(--r-${radius});`);
});

it("draws the redesign's palette: white and near-black grounds, one orange", () => {
  const dark = colors(root);
  const day = { ...dark, ...colors(light) };
  expect([day.bg0, day.bg2, day.canvas, day.inset]).toEqual(["#ffffff", "#ffffff", "#fafafa", "#f5f5f5"]);
  expect([dark.bg0, dark.bg2, dark.inset, dark.canvas]).toEqual(["#1a1816", "#211f1d", "#2a2827", "#141414"]);
  expect(day.signal).toBe("#ff5e1e");
  expect(dark.signal).toBe("#ff5e1e");
  // Legacy Navigator screens follow the brand orange, not the old violet.
  expect(day["nav-accent"]).toBe(day["signal-text"]);
  expect(dark["nav-accent"]).toBe(dark["signal-text"]);
});

it.each(Object.keys(themes) as Theme[])("keeps %s hover and selection visible: raised, inset and card are distinct", (theme) => {
  const tokens = { ...colors(root), ...colors(themes[theme]) };
  // Hover and selected states fill with `inset`; on a raised (`bg3`) surface they must still show.
  expect(tokens.inset, `${theme}: inset vs bg3`).not.toBe(tokens.bg3);
  expect(tokens.inset, `${theme}: inset vs bg2`).not.toBe(tokens.bg2);
});
