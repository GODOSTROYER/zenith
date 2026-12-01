// Contact sheet of every scene change (mid-wipe) and evenly spaced frames from a rendered film.
// Usage: node tools/seams.mjs renders/draft.mp4
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const film = JSON.parse(readFileSync('tools/film.json', 'utf8'));
const src = process.argv[2];
const last = film.scenes.at(-1), total = last.start + last.duration;
mkdirSync('.shots/film', { recursive: true });
const sheet = (times, out, cols) => {
  const inputs = times.flatMap((t) => ['-ss', String(t), '-i', src]);
  const scale = times.map((_, i) => `[${i}:v]trim=end_frame=1,setpts=PTS-STARTPTS,scale=640:360[v${i}]`).join(';');
  const layout = times.map((_, i) => `${(i % cols) * 640}_${Math.floor(i / cols) * 360}`).join('|');
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', `${scale};${times.map((_, i) => `[v${i}]`).join('')}xstack=inputs=${times.length}:layout=${layout}:fill=black`, '-frames:v', '1', out]);
};
sheet(film.scenes.slice(1).flatMap((s) => [s.start - 0.05, s.start + 0.2, s.start + 0.3, s.start + 0.6]), '.shots/film/seams.png', 4);
const step = 2.4, all = Array.from({ length: Math.floor(total / step) }, (_, i) => +(i * step + 0.4).toFixed(2));
for (let i = 0; i < all.length; i += 16) sheet(all.slice(i, i + 16), `.shots/film/frames-${i / 16}.png`, 4);
console.log('ok');
