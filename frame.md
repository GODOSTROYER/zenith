# Zenith film: look and kit (binding)

Canvas 1920x1080, 60 fps. Modern, elegant, vibrant. **Show, don't tell**: at most ~5 words of on-screen copy at once, never a narration sentence. The picture must make sense on mute. Sister film of Vakya.

## Concept

**Zenith is the point directly overhead.** A cloud system is a small city of chunky blocks. At ground level you only ever see one block; from the zenith you see everything it holds up. The film's signature move is the **crane from street level to straight overhead**. Nothing bad is ever seen clearly from the ground; nothing is ever hidden from above.

The logo is the **Shift Register**: two offset slabs with a diagonal seam. Upper slab = *current*, lower slab = *proposed*. Apart = unreviewed. **In register = reviewed and approved.** Registering the two halves is the film's "solved" mark. It happens only: end of hook (brief), reveal, payoff (s07), close.

## Colour (exact; no other hues)

| Token | Hex | One meaning |
| --- | --- | --- |
| ink, ink-2, ink-3 | `#0D0E11` `#1B1C21` `#2A2B31` | dark ground, plates, dots |
| cream, sand | `#F6F4EE` `#E4DFD2` | light ground, type on dark |
| vermilion (deep) | `#F4552E` (`#B8391C`) | brand; what is PROPOSED; the mark |
| teal (deep) | `#19E0B0` (`#067A5F`) | LIVE / correct / current running system |
| berry (deep) | `#E3156F` (`#97084A`) | broken, destroyed, refused |
| amber | `#FFC145` | MONEY, approval, hold, drift |
| violet (deep) | `#7B5CFF` (`#4A2FC4`) | AGENTS (Navigator, Gimbal) |

Rules: whole-frame colour floods on hits; scenes alternate grounds; tone-on-tone slanted (45 degree "/") slabs drift in big flat fields; ink type on vermilion, amber, teal; cream type on ink, berry, violet. On a vermilion ground the mark is cream or ink. No gradients on text, no glass, no neon glow soup, no full-screen linear gradients on dark (radial pools are fine). The angle of every diagonal is the mark's seam: 45 degrees, "/" leaning right.

## Type

`"Manrope V"` 800, letter-spacing -0.04em, display 120-340 px (numerals up to 700, cropped); 600 labels 28-44 px; minimum 24 px. `"JB Mono"` 600 only for node names, sizes and money. Serif `"Serif Z"` italic at most once per scene, optional. Declare what you use:

```css
@font-face { font-family: "Manrope V"; src: url("assets/fonts/manrope.woff2") format("woff2"); font-weight: 200 800; }
@font-face { font-family: "JB Mono"; src: url("assets/fonts/jetbrains-mono.woff2") format("woff2"); font-weight: 100 800; }
@font-face { font-family: "Serif Z"; src: url("assets/fonts/instrument-serif-italic-latin.woff2") format("woff2"); font-style: italic; }
```

## Kit: `assets/zkit.js` -> `window.ZK` (already loaded by the page; never edit it)

Read the file first. It is the shared 3D world on Canvas 2D: camera (`cam`, pitch 90 = overhead), `ground`, `link`, `dot`, `node` (six fixed silhouettes), `list`/`prism`/`paint`, `mark`, `markSlabs`, `word` (the real drawn lettering), `star`, `gimbal`, easing helpers. **Every city in the film uses it, with these layouts and silhouettes.** If it lacks something, write a helper inside your own file. Canvas: `getContext('2d', { willReadFrequently: true })`.

The system (the product's own example, same in every scene):

| id | silhouette | label | est. |
| --- | --- | --- | --- |
| route | ring gate | app.example.com | |
| api | tower with cap | upload-api | $7 |
| worker | gear | process-worker (PROPOSED first, live later) | $7 |
| uploads | crate | uploads | $2.50 |
| results | stacked drum (database) | results | $12 |
| jobs | three slabs (queue) | process-jobs (PROPOSED first, live later) | $1 |

Before: route, api, uploads, results = **$22/mo est.** After: all six = **$30/mo est. (+$8)**. Deleting `results`: **-$12/mo est., risk HIGH, cuts 2 connections (api, worker); Zenith says "This deploy would be refused"** (its default policy). These are the product's real outputs. Money on screen always carries "est." (small is fine).

Other fixed shapes: **price tag** (amber rounded pill with a punched hole, JB Mono ink text, swings from its hole); **ghost** = dashed vermilion outline, faint fill; **person** = circle head + half-pill shoulders, cream or vermilion, no face; **Gimbal** = `ZK.gimbal`, eye colour by state: violet planning, amber awaiting approval, teal verified, berry blocked; **plate** = rounded dark ground slab; **chapter rail** = five short 45-degree slashes top-left (x 96, y 84; 34 px long, 12 px wide, gap 14) in s04-s08, the current one vermilion (ink on vermilion/amber/teal grounds), others 25% opacity.

## Motion

Camera-led and physical, 120 BPM: **every accent lands on a multiple of 0.5 s local time**. Weight: anticipation, overshoot, recoil, decreasing bounces, one-frame flash, 2-3 shock rings, small camera shake. Eases: `expo.out`/`power3.out` arrive, `power4.inOut` camera, `back.out(1.6-2)` pops, `power3.in` leave. Something always moves, one thing leads the eye. Motion blur (temporal accumulation) on whips is welcome. One small joke per chapter. Contrast: the loudest scene is followed by a sparse one.

## Transitions

The root wipes scene to scene with a **45-degree slanted bar in two offset halves that slide into register** (0.5 s, starting exactly at the incoming scene's start). Author each scene 0.5 s longer than its slot (not s10) with a moving hold, never a fade-out. First and last frames are in STORYBOARD.md; keep to them so seams meet.

## Technical contract

- File = one bare `<template>` and nothing outside. Inside: `<style>`, `<div id="root" data-composition-id="ID" data-width="1920" data-height="1080">`, `<script>`.
- `#root { position:absolute; inset:0; overflow:hidden; }`. Full-bleed background = child div `class="clip"` with `data-start="0" data-duration="FULL" data-track-index="0"`; a full-size canvas may sit above it.
- Scope every class/id with the scene prefix (`s01-`), CSS as `[data-composition-id="ID"] .s01-x`. All scenes share one page.
- Exactly one `gsap.timeline({ paused: true })`, registered last: `window.__timelines["ID"] = tl`. GSAP and ZK are preloaded: do not load them. IIFE. Query only via `document.querySelector('[data-composition-id="ID"] .s01-x')` with hardcoded strings (no template literals in querySelector).
- Canvas: drive with `tl.fromTo(clock,{t:0},{t:DUR,duration:DUR,ease:'none',onUpdate:()=>draw(clock.t)},0)` and call `draw(0)` once; everything a pure function of t. Redraw after `document.fonts.ready` and after images decode, using the current clock value.
- Deterministic, seekable both ways: no Math.random/Date/rAF/setTimeout, no CSS animations/transitions, no `repeat:-1`. One owner per property at a time. No tweening clip-path strings (use a proxy with onUpdate, or a CSS variable).
- No network, no `<audio>`, no `<br>`. Images by relative path `assets/ui/...`. Never tween `.clip` visibility.
- Performance: a frame should draw in under ~25 ms; temporal blur at most 5 samples and only during whips; under ~250 DOM nodes; no large animated CSS blurs.

## Check your own frames

`node tools/shot.mjs ID t1 t2 ...` (run from the film folder) writes `.shots/ID-<t>.png` and `.shots/ID-sheet.png`, prints errors. Look, judge, iterate at least three rounds. Then `node tools/playcheck.mjs ID` must report 0 differences.
