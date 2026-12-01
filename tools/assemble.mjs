// Writes index.html from tools/film.json: scenes, bar wipes and whichever audio exists.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const film = JSON.parse(readFileSync('tools/film.json', 'utf8'));
// ONLY=<scene id> builds a short test film from one scene.
if (process.env.ONLY) {
  film.scenes = film.scenes.filter((s) => s.id === process.env.ONLY).map((s) => ({ id: s.id, start: 0, duration: Math.min(s.duration, 2) }));
  if (!film.scenes.length) throw new Error(`Unknown scene ${process.env.ONLY}`);
}
const last = film.scenes.at(-1);
const total = last.start + last.duration;
const ground = film.ground ?? '#0e1512';
const hosts = film.scenes
  .map(
    (s, i) =>
      `      <div class="wrap${s.wipe ? ' ' + (s.direction ?? 'right') : ''}" id="w${i}" style="z-index:${i + 1}"><div id="h-${s.id}" data-composition-id="${s.id}" data-composition-src="compositions/${s.id}.html" data-start="${s.start}" data-duration="${s === last ? s.duration : s.duration + 0.5}" data-track-index="${1 + (i % 2)}" data-width="1920" data-height="1080"></div></div>`,
  )
  .join('\n');
const wiped = film.scenes.map((s, i) => [s, i]).filter(([s]) => s.wipe);
const bars = wiped
  .map(
    ([s, i]) =>
      `      <div class="clip wipe-clip" data-start="${s.start}" data-duration="0.6" data-track-index="5" id="wc${i}"><div class="wipe" id="wb${i}" style="background:${s.wipe}"></div></div>`,
  )
  .join('\n');
const seams = wiped
  .map(([s, i]) => `seam(${i}, ${s.start}, "${s.direction ?? 'right'}");`)
  .join('\n        ');
const a = film.audio ?? {};
const audio = [
  ['vo', a.voice, 1, 10],
  ['bgm', a.music, 1, 11],
  ['sfx', a.effects, a.effectsVolume ?? 0.5, 12],
]
  .filter(([, src]) => src && existsSync(src))
  .map(
    ([id, src, vol, track]) =>
      `      <audio id="${id}" src="${src}" data-start="0" data-duration="${total}" data-track-index="${track}" data-volume="${vol}"></audio>`,
  );
writeFileSync(
  'index.html',
  `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    <title>${film.title}</title>
    <script>window.__FILM_SUPERSAMPLE = ${Number(process.env.SUPERSAMPLE ?? 1)};</script>
    <script src="assets/hidpi.js"></script>
    <script src="assets/gsap.min.js"></script>
    <script src="assets/zkit.js"></script>
    <style>
      @font-face { font-family: "Manrope V"; src: url("assets/fonts/manrope.woff2") format("woff2"); font-weight: 200 800; }
      @font-face { font-family: "JB Mono"; src: url("assets/fonts/jetbrains-mono.woff2") format("woff2"); font-weight: 100 800; }
      @font-face { font-family: "Serif Z"; src: url("assets/fonts/instrument-serif-italic-latin.woff2") format("woff2"); font-style: italic; }
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: 1920px; height: 1080px; overflow: hidden; background: ${ground}; }
      #root { position: relative; width: 100%; height: 100%; overflow: hidden; background: ${ground}; font-family: "Manrope V", sans-serif; }
      .wrap { position: absolute; inset: 0; pointer-events: none; }
      .wrap > div { position: absolute; inset: 0; }
      .wipe-clip { position: absolute; inset: 0; z-index: 50; overflow: hidden; }
      .wipe { position: absolute; inset: 0; --c: -400px; --s: 0px; clip-path: polygon(calc(var(--c) + var(--s) - 75px) 0px, calc(var(--c) + var(--s) + 75px) 0px, calc(var(--c) + var(--s) - 465px) 540px, calc(var(--c) - var(--s) - 465px) 540px, calc(var(--c) - var(--s) - 1005px) 1080px, calc(var(--c) - var(--s) - 1155px) 1080px, calc(var(--c) - var(--s) - 615px) 540px, calc(var(--c) + var(--s) - 615px) 540px); }
      .wrap.right { --c: -400px; --s: 0px; clip-path: polygon(-2000px 0px, calc(var(--c) + var(--s)) 0px, calc(var(--c) + var(--s) - 540px) 540px, calc(var(--c) - var(--s) - 540px) 540px, calc(var(--c) - var(--s) - 1080px) 1080px, -2000px 1080px); }
      .wrap.left { --c: 3400px; --s: 0px; clip-path: polygon(4000px 0px, calc(var(--c) + var(--s)) 0px, calc(var(--c) + var(--s) - 540px) 540px, calc(var(--c) - var(--s) - 540px) 540px, calc(var(--c) - var(--s) - 1080px) 1080px, 4000px 1080px); }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="1920" data-height="1080">
${hosts}
${bars}
${audio.join('\n')}
    </div>
    <script>
      (function () {
        const tl = gsap.timeline({ paused: true });
        const D = 0.5, E = "power3.inOut";
        function seam(i, t, dir) {
          const from = dir === "right" ? -400 : 3400, to = dir === "right" ? 3400 : -400;
          const k = dir === "right" ? 1 : -1;
          ["#w" + i, "#wb" + i].forEach((q) => {
            tl.fromTo(q, { "--c": from + "px" }, { "--c": to + "px", duration: D, ease: E, immediateRender: true }, t);
            tl.fromTo(q, { "--s": 230 * k + "px" }, { "--s": "0px", duration: D * 0.62, ease: "power3.out", immediateRender: true }, t);
          });
        }
        ${seams}
        window.__timelines["main"] = tl;
      })();
    </script>
  </body>
</html>
`,
);
console.log('index.html', {
  total,
  missing: film.scenes.filter((s) => !existsSync(`compositions/${s.id}.html`)).map((s) => s.id),
  audio: audio.length,
});
