// Renders one scene at given times: PNGs plus a contact sheet in .shots/.
// Usage: node tools/shot.mjs <composition-id> <t> [t...]
import { serve } from './serve.mjs';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const { loadChromium } = await import('./playwright.mjs');
const chromium = await loadChromium(root);
const [id, ...times] = process.argv.slice(2);
const file = join(root, 'compositions', `${id}.html`);
if (!existsSync(file)) throw new Error(`Missing ${file}`);
const page_ = `<!doctype html><meta charset="utf-8"><style>*{margin:0;padding:0;box-sizing:border-box}html,body{width:1920px;height:1080px;overflow:hidden;background:#000}#host{position:absolute;inset:0;width:1920px;height:1080px}</style><script src="assets/hidpi.js"></script><script src="assets/gsap.min.js"></script><script src="assets/zkit.js"></script><script>window.__timelines={}</script><div id="host"></div>`;
const server = await serve(root, page_);
const browser = await chromium.launch();
const SCALE = Number(process.env.SCALE ?? 1);
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: SCALE });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text()));
page.on('requestfailed', (r) => errors.push(`request failed ${r.url()}`));
page.on('response', (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.evaluate(async (html) => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const tpl = doc.querySelector('template');
  if (!tpl) throw new Error('No <template>');
  const host = document.getElementById('host');
  const content = document.importNode(tpl.content, true);
  const scripts = [...content.querySelectorAll('script')];
  scripts.forEach((s) => s.remove());
  host.append(content);
  await Promise.all([
    document.fonts.load('800 40px "Manrope V"'),
    document.fonts.load('700 40px "JB Mono"'), document.fonts.load('italic 400 40px "Serif Z"'),
  ]).catch(() => {});
  await document.fonts.ready;
  for (const s of scripts) {
    const n = document.createElement('script');
    n.textContent = s.textContent;
    document.body.append(n);
  }
}, readFileSync(file, 'utf8'));
const info = await page.evaluate((k) => {
  const tl = window.__timelines[k];
  return tl ? { duration: tl.duration(), nodes: document.querySelectorAll('#host *').length } : null;
}, id);
if (!info) errors.push(`window.__timelines["${id}"] is not registered`);
mkdirSync(join(root, '.shots'), { recursive: true });
const shots = [];
for (const t of times) {
  await page.evaluate(([k, at]) => { window.__timelines[k]?.seek(at, false); }, [id, Number(t)]);
  await page.waitForTimeout(40);
  const path = join(root, '.shots', `${id}-${t}${SCALE === 1 ? '' : '@' + SCALE}.png`);
  await page.screenshot({ path });
  shots.push([t, readFileSync(path).toString('base64')]);
}
const cols = Math.min(4, shots.length) || 1;
const sheet = await browser.newPage({ viewport: { width: cols * 480, height: Math.ceil(shots.length / cols) * 300 } });
await sheet.setContent(
  `<body style="margin:0;background:#333;display:grid;grid-template-columns:repeat(${cols},480px);font:600 18px sans-serif;color:#fff">${shots.map(([t, b]) => `<div><img width=480 height=270 style="display:block" src="data:image/png;base64,${b}"><div style="padding:3px 8px">${t}s</div></div>`).join('')}</body>`,
);
await sheet.waitForTimeout(100);
await sheet.screenshot({ path: join(root, '.shots', `${id}-sheet.png`) });
console.log(JSON.stringify({ id, ...info, errors }, null, 1));
await browser.close();
server.close();
