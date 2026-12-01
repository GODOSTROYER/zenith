// Builds film.json cues from the scene reports: [time, sound, gain?]. Default gains per sound.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const G = { 'impact-bass-1': 0.6, 'impact-bass-2': 0.5, whoosh: 0.32, 'whoosh-short': 0.26, 'whoosh-cinematic': 0.38, click: 0.32, 'click-soft': 0.24, pop: 0.3, ping: 0.2, chime: 0.28, sparkle: 0.2, riser: 0.3, error: 0.22, 'glitch-1': 0.32, 'glitch-2': 0.32, 'glitch-3': 0.28, 'key-press': 0.16, typing: 0.2, notification: 0.2 };
const A = { b1: 'impact-bass-1', b2: 'impact-bass-2', w: 'whoosh', ws: 'whoosh-short', wc: 'whoosh-cinematic', c: 'click', cs: 'click-soft', p: 'pop', pi: 'ping', ch: 'chime', sp: 'sparkle', r: 'riser', e: 'error', g1: 'glitch-1', g2: 'glitch-2', g3: 'glitch-3', k: 'key-press', t: 'typing', n: 'notification' };
const S = JSON.parse(readFileSync('tools/cues.json', 'utf8'));
const out = [];
for (const [scene, line] of Object.entries(S))
  for (const tok of line.trim().split(/\s+/)) {
    const [t, s, v] = tok.split(':');
    if (!A[s]) throw new Error(`${scene}: ${tok}`);
    out.push([scene, Number(t), A[s], v ? Number(v) : G[A[s]]]);
  }
const film = JSON.parse(readFileSync('tools/film.json', 'utf8'));
film.cues = out;
writeFileSync('tools/film.json', JSON.stringify(film, null, 1) + '\n');
console.log(out.length, 'cues');
