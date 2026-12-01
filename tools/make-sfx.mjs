// Turns film.json cues ([scene, localSeconds, sound, volume]) plus a whoosh per wipe into tools/sfx.json.
// Sounds: assets/sfx/<name>.mp3, copied from the HyperFrames media-use skill (audio/assets/sfx).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const film = JSON.parse(readFileSync('tools/film.json', 'utf8'));
const last = film.scenes.at(-1);
const total = last.start + last.duration;
const start = Object.fromEntries(film.scenes.map((s) => [s.id, s.start]));
const len = {};
const dur = (n) =>
  (len[n] ??= Number(
    execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', `assets/sfx/${n}.mp3`]).toString(),
  ));
const cues = (film.cues ?? []).map(([s, t, n, v]) => {
  if (!(s in start)) throw new Error(`Unknown scene ${s}`);
  return [+(start[s] + t).toFixed(3), n, v];
});
const seams = film.scenes.filter((s) => s.wipe).map((s) => [s.start, 'whoosh-short', 0.28]);
const list = [...cues, ...seams]
  .sort((x, y) => x[0] - y[0])
  .map(([t, n, v]) => [t, n, v, +Math.min(dur(n), total - t, 3.5).toFixed(3)]);
writeFileSync('tools/sfx.json', JSON.stringify({ total, list }));
console.log(list.length, 'cues');
