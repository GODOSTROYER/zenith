// Compares continuous 30 fps playback with direct seeks, in both directions.
import { readFileSync } from 'node:fs';
import { serve } from './serve.mjs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const { loadChromium } = await import('./playwright.mjs');
const chromium = await loadChromium(root);
const server = await serve(root, '<!doctype html><meta charset=utf-8><style>*{margin:0;padding:0;box-sizing:border-box}#host{position:absolute;inset:0;width:1920px;height:1080px}</style><script src="assets/hidpi.js"></script><script src="assets/gsap.min.js"></script><script src="assets/zkit.js"></script><script>window.__timelines={}</script><div id=host></div>');
const b = await chromium.launch();
for (const id of process.argv.slice(2)) {
  const open = async () => { const p = await b.newPage({ viewport: { width: 1920, height: 1080 } }); await p.goto(`http://127.0.0.1:${server.address().port}/`); await p.evaluate(async (h) => { const c = document.importNode(new DOMParser().parseFromString(h, 'text/html').querySelector('template').content, true); const s = [...c.querySelectorAll('script')]; s.forEach((x) => x.remove()); document.getElementById('host').append(c); await document.fonts.ready; for (const x of s) { const n = document.createElement('script'); n.textContent = x.textContent; document.body.append(n); } }, readFileSync(join(root, 'compositions', `${id}.html`), 'utf8')); return p; };
  const p = await open(), q = await open();
  const snap = (pg) => pg.evaluate(() => [...document.querySelectorAll('#host *')].map((e) => { const c = getComputedStyle(e); return [c.opacity === '1' ? '' : (+c.opacity).toFixed(2), c.visibility[0], c.transform === 'none' ? '' : c.transform.replace(/-?\d+\.\d+(e-?\d+)?/g, (n) => (+n).toFixed(1)), e.getAttribute('d')?.length ?? ''].join('|'); }));
  const name = (pg, i) => pg.evaluate((k) => { const e = document.querySelectorAll('#host *')[k]; return e.tagName + '.' + (e.getAttribute('class') ?? ''); }, i);
  const bad = new Map();
  const dur = await p.evaluate((k) => window.__timelines[k].duration(), id);
  for (let f = 0; f <= dur * 30; f++) {
    await p.evaluate(([k, t]) => { window.__timelines[k].seek(t, false); }, [id, f / 30]);
    if (f % 6) continue;
    const jump = (f * 7919) % Math.floor(dur * 30);
    await q.evaluate(([k, a, t]) => { window.__timelines[k].seek(a, false); window.__timelines[k].seek(t, false); }, [id, jump / 30, f / 30]);
    const [A, B] = [await snap(p), await snap(q)];
    A.forEach((x, i) => { if (x !== B[i] && !bad.has(i)) bad.set(i, [(f / 30).toFixed(2), x, B[i]]); });
  }
  console.log(id, 'differences:', bad.size);
  for (const [i, v] of [...bad].slice(0, 6)) console.log('   ', await name(p, i), v.map((x) => String(x).slice(0, 90)).join('  <>  '));
  await p.close(); await q.close();
}
await b.close(); server.close();
